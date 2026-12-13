"""Desktop-only Higgsfield client. The CLI owns authentication and the billing workspace."""

import hashlib
import http.client
import ipaddress
import json
import math
import os
import re
import shutil
import socket
import ssl
import subprocess
from decimal import Decimal
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from threading import Event, Lock, Thread
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from . import studio, studio_recipes, workspace
from .production import _binary
from .projects import MAX_UPLOAD, ProjectError, _read, _require


def _error(message="Verifică sesiunea Higgsfield și conexiunea, apoi încearcă să citești din nou starea."):
    return ProjectError(503, "PROVIDER_UNAVAILABLE", message)


def _cli(*args, timeout=30):
    """Fixed commands only. Neither provider diagnostics nor the browser login URL leave the worker."""
    try:
        binary = _binary("HIGGSFIELD")
        login = args == ("auth", "login")
        result = subprocess.run([binary, *args, *([] if login else ["--json"])], stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL if login else subprocess.PIPE, stderr=subprocess.DEVNULL,
                                check=True, timeout=timeout)
        if login:
            return
        raw = result.stdout.decode().strip()
        if args == ("workspace", "status"):
            if raw == "No workspace selected.":
                return None
            try:
                return json.loads(raw)
            except ValueError:
                # Some CLI builds print a selected workspace as a single line even with --json.
                match = re.search(r"\b[\da-fA-F]{8}(?:-[\da-fA-F]{4}){3}-[\da-fA-F]{12}\b", raw)
                if match:
                    return match[0]
                raise
        return json.loads(raw)
    except (OSError, ValueError, ProjectError, subprocess.SubprocessError):
        raise _error() from None


def _identifier(value):
    if isinstance(value, list) and len(value) == 1:
        value = value[0]
    if isinstance(value, dict):
        value = value.get("id") or value.get("upload_id") or value.get("media_id") or value.get("job_id")
    try:
        if not isinstance(value, str):
            raise ValueError
        return str(UUID(value))
    except ValueError:
        raise _error("Higgsfield nu a confirmat identificatorul operațiunii.") from None


def _account():
    account = _cli("account", "status")
    scope = _cli("workspace", "status")
    if not isinstance(account, dict) or "credits" not in account:
        raise _error()
    user = account.get("email") or account.get("user_id") or account.get("id")
    if not isinstance(user, str) or not user.strip():
        raise _error("Nu am putut verifica titularul contului Higgsfield.")
    if isinstance(scope, dict):
        scope = scope.get("workspace") or scope
        if isinstance(scope, dict):
            scope = scope.get("workspace_id") or scope.get("id")
            if not scope:
                raise _error("Nu am putut verifica spațiul de facturare.")
    if scope is not None and (not isinstance(scope, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", scope)):
        raise _error()
    digest = hashlib.sha256(json.dumps([user, scope]).encode()).hexdigest()
    label = user[:1] + "•••@" + user.split("@")[-1] if re.fullmatch(r"[^@\s]+@[\w.-]+", user) else "Cont personal"
    return digest, {"account": label, "workspace": "Personal" if scope is None else "ID …" + scope[-8:]}


def _voices():
    result = _cli("voices", "list", "--size", "100")
    items = result.get("items") if isinstance(result, dict) else result
    if not isinstance(items, list):
        raise _error()
    voices = []
    for item in items:
        if (isinstance(item, dict) and item.get("voice_type", item.get("type")) == "preset"
                and item.get("status", "completed") == "completed"
                and isinstance(item.get("id"), str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", item["id"])):
            name = item.get("name") or item.get("display_name")
            voices.append({"id": item["id"], "name": name[:90] if isinstance(name, str) else item["id"]})
    return voices


def _inputs(store, pid, job, verify):
    """Upload each authorized asset once. Never expose a local path as a model argument."""
    uploads = {}
    for ref in job["references"]:
        aid = ref["asset_id"]
        if aid in uploads:
            continue
        asset, path = workspace.asset_path(store, pid, aid)
        _require(studio.ROLES[ref["role"]] == asset["kind"] and path.stat().st_nlink == 1)
        with TemporaryDirectory() as tmp:
            source = Path(tmp) / ("reference" + path.suffix)
            shutil.copyfile(path, source)
            verify()
            uploads[aid] = _identifier(_cli("upload", "create", str(source), timeout=180))
    return uploads


def _params(job, uploads):
    """Use exactly the same arguments for the real quote, price recheck and single submission."""
    model = job["model"]
    _require(studio.MODELS[job["kind"]] == model and model != "blender")
    prompt = job["prompt"]
    if job["kind"] == "voice":
        line = {"text": prompt, "voice_id": job["voice_id"], "voice_type": "preset"}
        return [model, "--dialogue", json.dumps([line], ensure_ascii=False)]
    # CLI parameters can interpret a leading @ as a file, or -- as another flag.
    if prompt.startswith(("@", "-")):
        prompt = " " + prompt
    args = [model, "--prompt", prompt, "--aspect-ratio", job["aspect"]]
    if job["kind"] == "video":
        args += ["--resolution", "480p", "--duration", str(job["duration_s"]), "--draft", "true",
                 "--generate-audio", str(job["generate_audio"]).lower(),
                 "--mode", "omni_reference" if job["references"] else "t2v"]
    elif job["kind"] == "portrait":
        args += ["--quality", "2k"]
    else:
        _require(job["resolution"] == studio_recipes.resolution(job["kind"]))
        args += ["--resolution", job["resolution"], "--thinking-level", "high", "--batch-size", "1",
                 "--output-format", "png", "--enable-image-search", "false", "--enable-web-search", "false"]
    flags = {"motion": "--video-references", "sound": "--audio-references",
             "opening": "--start-image", "ending": "--end-image"}
    for ref in job["references"]:
        flag = flags.get(ref["role"], "--image-references") if job["kind"] == "video" else "--image-references"
        args += [flag, _identifier(uploads[ref["asset_id"]])]
    return args


def _price(args):
    result = _cli("generate", "cost", *args)
    price = result.get("credits") if isinstance(result, dict) else None
    if type(price) not in (int, float) or not math.isfinite(price) or price <= 0:
        raise _error("Higgsfield nu a confirmat un preț valid. Generarea nu a pornit.")
    return price


def _total(unit, count):
    return float(Decimal(str(unit)) * count)


def _limit(job):
    return 1 if job["kind"] in ("voice", "video", "previs") else 4


def _download(url, target):
    """Accept only a bounded HTTPS response from a public IP. Never forward cookies or follow redirects."""
    try:
        if not isinstance(url, str):
            raise ValueError
        parsed = urlsplit(url)
        if (parsed.scheme != "https" or not parsed.hostname or parsed.port not in (None, 443)
                or parsed.username is not None or parsed.password is not None or parsed.fragment):
            raise ValueError
        addresses = socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)
        ips = [ipaddress.ip_address(a[4][0]) for a in addresses]
        if not ips or any(not ip.is_global or ip.is_multicast for ip in ips):
            raise ValueError
        # Connect to the checked address, retaining TLS verification and SNI for the original host.
        conn = http.client.HTTPSConnection(parsed.hostname, timeout=45)
        try:
            with socket.create_connection((addresses[0][4][0], 443), timeout=45) as sock:
                conn.sock = ssl.create_default_context().wrap_socket(sock, server_hostname=parsed.hostname)
                conn.request("GET", (parsed.path or "/") + ("?" + parsed.query if parsed.query else ""))
                response = conn.getresponse()
                length = response.getheader("Content-Length")
                if response.status != 200 or (length is not None and not 0 < int(length) <= MAX_UPLOAD):
                    raise ValueError
                with target.open("xb") as file:
                    while block := response.read(1024 * 128):
                        if file.tell() + len(block) > MAX_UPLOAD:
                            raise ValueError
                        file.write(block)
                    if not file.tell() or (length is not None and file.tell() != int(length)):
                        raise ValueError
        finally:
            conn.close()
    except (OSError, ValueError, TypeError, http.client.HTTPException):
        raise _error("Nu am putut descărca rezultatul. Verifică aceeași operațiune în Studio.") from None


def _suffix(file, kind):
    head = file.read(16)
    file.seek(0)
    if kind == "video" and head[4:8] == b"ftyp":
        return ".mp4"
    if kind == "voice":
        if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
            return ".wav"
        if head[:3] == b"ID3" or (len(head) >= 2 and head[0] == 255 and head[1] & 224 == 224):
            return ".mp3"
    elif kind != "video":
        if head.startswith(b"\x89PNG\r\n\x1a\n"):
            return ".png"
        if head.startswith(b"\xff\xd8\xff"):
            return ".jpg"
        if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
            return ".webp"
    raise _error("Formatul rezultatului primit diferă de cel cerut. Verifică operațiunea în Higgsfield.")


class Higgsfield:
    def __init__(self, store):
        self.store = store
        self.record = store.root / ".higgsfield"
        self.owner = self.record.read_text() if self.record.is_file() and not self.record.is_symlink() else None
        self.info = {}
        self.lock = Lock()
        self.stop = Event()
        self.checking = set()
        self.watching = set()
        self.estimates = {}

    def status(self):
        def available(name):
            try:
                _binary(name)
                return True
            except ProjectError:
                return False
        state = "ready" if self.info else "linked" if self.owner else "off"
        return {"state": state if available("HIGGSFIELD") else "missing",
                "blender": available("BLENDER"), **self.info}

    def connection(self, action):
        with self.lock:
            if action == "disconnect":
                self.stop.set()
                self.stop = Event()
                self.estimates.clear()
                self.record.unlink(missing_ok=True)
                self.owner, self.info = None, {}
            else:
                if action == "login":
                    _require(not self.owner)
                    _cli("auth", "login", timeout=240)
                self.info = {}
                owner, info = _account()
                if self.owner and self.owner != owner:
                    raise _error("Contul sau spațiul de facturare s-a schimbat. Deconectează Higgsfield din GSD.")
                self.store.root.mkdir(mode=0o700, parents=True, exist_ok=True)
                with NamedTemporaryFile(mode="w", dir=self.store.root, delete=False) as file:
                    file.write(owner)
                Path(file.name).replace(self.record)
                self.owner, self.info = owner, info
        if action != "disconnect":
            self.resume()
        return self.status()

    def resume(self):
        """Only follow accepted jobs from the linked profile. Never replay a claim or an upload."""
        if not self.owner:
            return
        for directory in self.store.root.glob("prj_*"):
            if directory.is_symlink() or (directory / "project.json").is_symlink():
                continue
            try:
                state = _read(self.store._directory(directory.name))
                for job in state.get("workspace", {}).get("generations", []):
                    if (job.get("connector") == "higgsfield" and job["status"] == "running"
                            and job.get("provider_job_id")
                            and state.get("higgsfield", {}).get(job["id"], {}).get("owner") == self.owner):
                        self._monitor(directory.name, job["id"])
            except (ProjectError, OSError, ValueError, KeyError):
                continue

    def verify(self, owner=None):
        if not self.owner:
            raise _error("Conectează Higgsfield în Conexiuni.")
        expected = owner or self.owner
        current, info = _account()
        if current != expected or self.owner != expected:
            self.info = {}
            raise _error("Verifică în Conexiuni contul și spațiul de facturare folosite la propunere.")
        self.info = info
        return current

    def voices(self):
        self.verify()
        return _voices()

    def estimate(self, pid, gid, revision, voice_id=None):
        """Price sample text only. Keep the account binding and the ceiling in this process."""
        ws = workspace.get_brief(self.store, pid)
        job, _ = studio._job(ws, gid, "permission", "quoted", "approved")
        _require(ws["revision"] == revision and (not job.get("connector") or job["status"] == "permission"))
        _require(job["model"] != "blender" and (job["kind"] == "voice") == bool(voice_id))
        owner = self.verify()
        sample = job | {"prompt": "A studio still life", "references": []}
        if voice_id:
            _require(voice_id in {v["id"] for v in _voices()})
            sample.update(voice_id=voice_id, prompt="a" * len(job["prompt"]))
        unit = _price(_params(sample, {}))
        with self.lock:
            _require(self.owner == owner)
            self.estimates[pid, gid, voice_id] = (owner, unit)
        return {"totals": [_total(unit, n) for n in range(1, _limit(job) + 1)]}

    def generate(self, pid, gid, revision, credits, count, voice_id=None):
        with self.lock:
            estimate = self.estimates.get((pid, gid, voice_id))
        _require(estimate and credits == _total(estimate[1], count))
        quoted = self.quote(pid, gid, revision, voice_id, count=count, budget=credits, expected=estimate[0])
        job, _ = studio._job(quoted, gid, "quoted")
        if job["estimated_credits"] > credits:
            return quoted
        return self.submit(pid, gid, quoted["revision"], job["estimated_credits"], budget=credits)

    def quote(self, pid, gid, revision, voice_id=None, *, count=1, budget=None, expected=None):
        owner = self.verify(expected)
        if voice_id:
            _require(voice_id in {v["id"] for v in _voices()})
        with workspace._change(self.store, pid, revision) as (state, ws):
            job, _ = studio._job(ws, gid, "permission", "quoted", "approved")
            _require(1 <= count <= _limit(job))
            _require(job["model"] != "blender" and (job["kind"] == "voice") == bool(voice_id))
            _require(not job.get("connector") or job["status"] == "permission")
            if voice_id:
                job["voice_id"] = voice_id
            job.pop("approval_revision", None)
            job.update(status="pricing", connector="higgsfield", transfer_revision=revision + 1)
            if budget is not None:
                job.update(batch_count=count, budget_credits=budget)
            state.setdefault("higgsfield", {})[gid] = {"owner": owner}

        def verify():
            self.verify(owner)
            studio._job(workspace.get_brief(self.store, pid), gid, "pricing")

        try:
            uploads = _inputs(self.store, pid, job, verify)
            verify()
            price = _total(_price(_params(job, uploads)), count)
        except (ProjectError, OSError):
            with self.store.locked(pid) as state:
                ws = workspace._workspace(state)
                current, _ = studio._job(ws, gid, "pricing")
                current.update(status="failed", failure="quote")
                ws["revision"] += 1
            raise
        with self.store.locked(pid) as state:
            ws = workspace._workspace(state)
            current, _ = studio._job(ws, gid, "pricing")
            current.update(status="quoted", estimated_credits=price)
            if budget is not None and price > budget:
                current["price_changed"] = True
            state["higgsfield"][gid]["uploads"] = uploads
            ws["revision"] += 1
        return ws

    def submit(self, pid, gid, revision, credits, *, budget=None):
        state = _read(self.store._directory(pid))
        ws = workspace._workspace(state)
        job, _ = studio._job(ws, gid, "quoted")
        _require(job.get("connector") == "higgsfield" and job.get("transfer_revision")
                 and credits == job["estimated_credits"] and ws["revision"] == revision)
        bound = state["higgsfield"][gid]
        count = job.get("batch_count", 1)
        _require(1 <= count <= _limit(job))
        ceiling = budget if budget is not None else credits
        self.verify(bound["owner"])
        args = _params(job, bound["uploads"])
        price = _price(args)
        self.verify(bound["owner"])
        total = _total(price, count)
        with workspace._change(self.store, pid, revision) as (state, current):
            active, _ = studio._job(current, gid, "quoted")
            if total > ceiling:
                active.update(estimated_credits=total, price_changed=True)
            else:
                # Claim the whole approved group before any create. One receipt per output.
                active.pop("price_changed", None)
                active.update(status="claimed", approval_revision=revision + 1,
                              claimed_revision=revision + 1, confirmed_credits=price, budget_credits=ceiling)
                ids = [gid]
                if count > 1:
                    active.update(group_id=gid, position=1)
                    for position in range(2, count + 1):
                        key = "gen_" + uuid4().hex
                        ids.append(key)
                        current["generations"].append(active | {"id": key, "position": position})
                        state["higgsfield"][key] = bound
        if total > ceiling:
            return current
        for index, key in enumerate(ids):
            try:
                if index:
                    self.verify(bound["owner"])
                    if _price(args) > price:
                        raise _error("Prețul a crescut. Am oprit variantele rămase.")
                    self.verify(bound["owner"])
                    studio._job(workspace.get_brief(self.store, pid), key, "claimed")
            except ProjectError:
                self._skip(pid, ids[index:])
                raise
            try:
                self._create(pid, key, args)
            except ProjectError:
                self._skip(pid, ids[index + 1:])
                raise
        return workspace.get_brief(self.store, pid)

    def _skip(self, pid, ids):
        if not ids:
            return
        with self.store.locked(pid) as state:
            ws = workspace._workspace(state)
            for job in ws["generations"]:
                if job["id"] in ids and job["status"] == "claimed":
                    job.update(status="failed", failure="skipped")
                    job.pop("confirmed_credits", None)
            ws["revision"] += 1

    def _create(self, pid, gid, args):
        try:
            created = _cli("generate", "create", *args, timeout=90)
            if isinstance(created, dict):
                created = created.get("job_ids", [created])
            if not isinstance(created, list) or len(created) != 1:
                raise _error()
            receipt = _identifier(created[0])
        except ProjectError:
            raise _error("Trimitere neconfirmată. Verifică operațiunile din Higgsfield. Nu reporni generarea.") from None
        with self.store.locked(pid) as state:
            ws = workspace._workspace(state)
            current = next(j for j in ws["generations"] if j["id"] == gid)
            _require(current["status"] in ("claimed", "superseded")
                     and not any(j.get("provider_job_id") == receipt for j in ws["generations"]))
            current["provider_job_id"] = receipt
            if current["status"] == "claimed":
                current["status"] = "running"
            ws["revision"] += 1
        if current["status"] == "running":
            self._monitor(pid, gid)

    def _monitor(self, pid, gid):
        with self.lock:
            key = (pid, gid, self.stop)
            if not self.owner or key in self.watching:
                return
            self.watching.add(key)

        def watch():
            try:
                self._watch(*key)
            finally:
                with self.lock:
                    self.watching.discard(key)
        Thread(target=watch, daemon=True).start()

    def _watch(self, pid, gid, stop):
        attempt = 0
        while not stop.wait(4 if attempt < 6 else 15 if attempt < 84 else 60):
            attempt += 1
            try:
                # Check local state first, including after a stage revision or disconnect.
                job = next((j for j in workspace.get_brief(self.store, pid).get("generations", [])
                            if j["id"] == gid), None)
                if not job or job["status"] != "running":
                    return
                ws = self.check(pid, gid)
                if not any(j["id"] == gid and j["status"] == "running" for j in ws["generations"]):
                    return
            except ProjectError as error:
                if error.status == 404:
                    return
                # Retry receipt reads and downloads only. No path back to create.
                attempt = max(attempt, 6)
            except (OSError, subprocess.SubprocessError):
                attempt = max(attempt, 6)

    def check(self, pid, gid, revision=None):
        with self.lock:
            if gid in self.checking:
                if revision is None:
                    return workspace.get_brief(self.store, pid)
                raise _error("Verific deja această operațiune.")
            self.checking.add(gid)
        try:
            ws = self._result(pid, gid, revision)
        finally:
            with self.lock:
                self.checking.discard(gid)
        if revision is not None and any(j["id"] == gid and j["status"] == "running" for j in ws["generations"]):
            self._monitor(pid, gid)
        return ws

    def _result(self, pid, gid, revision):
        state = _read(self.store._directory(pid))
        ws = workspace._workspace(state)
        job, _ = studio._job(ws, gid, "running")
        _require(job.get("connector") == "higgsfield" and (revision is None or revision == ws["revision"]))
        owner = state["higgsfield"][gid]["owner"]
        self.verify(owner)
        receipt = job["provider_job_id"]
        result = _cli("generate", "get", _identifier(receipt))
        if (not isinstance(result, dict) or result.get("id") != receipt or
                result.get("job_type") != job["model"] or self.owner != owner):
            raise _error("Operațiunea primită nu corespunde cererii.")
        if result.get("status") in ("failed", "cancelled", "canceled", "rejected"):
            with self.store.locked(pid) as state:
                ws = workspace._workspace(state)
                current, _ = studio._job(ws, gid, "running")
                current["status"] = "failed"
                ws["revision"] += 1
            return ws
        if result.get("status") != "completed":
            return ws
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "result"
            _download(result.get("result_url"), path)
            with path.open("rb") as file:
                name = "Higgsfield" + _suffix(file, job["kind"])
                role = "variant" if job["kind"] == "video" else "reference"

                def bind(current, asset):
                    active, stage = studio._job(current, gid, "running")
                    _require(active["provider_job_id"] == receipt and self.owner == owner)
                    asset["generation_id"] = gid
                    stage["asset_ids"].append(asset["id"])
                    active.update(status="completed", asset_id=asset["id"])

                latest = workspace.get_brief(self.store, pid)
                return workspace.add_asset(self.store, pid, latest["revision"], role, file,
                                           path.stat().st_size, name, ai_label=True, bind=bind)
