"""Create a synthetic project with three versions, or reopen it by project ID."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .example import EXAMPLES, make_source
from .projects import ProjectError, ProjectStore


def example_project(store):
    upload = json.loads((EXAMPLES / "upload.json").read_text(encoding="utf-8"))
    draft = json.loads((EXAMPLES / "edit.json").read_text(encoding="utf-8"))
    with TemporaryDirectory() as tmp:
        source = Path(tmp) / "source.mp4"
        make_source(source)
        saved = store.create(source, upload["transcript"])
    project_id = saved["project_id"]
    for field in ("id", "project_id", "version"):
        del draft[field]
    for segment in draft["segments"]:
        segment["src"] = saved["asset_id"]
    store.create_edit(project_id, draft)
    store.approve(project_id, 1, True)
    store.revise(project_id, 1, {"zooms": []})
    store.restore(project_id, 2, 1)
    return project_id


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project_id", nargs="?", help="Read an existing project without changing it")
    args = parser.parse_args()
    store = ProjectStore()
    try:
        project_id = args.project_id if args.project_id is not None else example_project(store)
        print(json.dumps(store.project(project_id), indent=2))
    except ProjectError as error:
        parser.exit(1, json.dumps(error.body, ensure_ascii=False) + "\n")
