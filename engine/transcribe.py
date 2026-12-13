"""Romanian word times from the cached multilingual model. No network fallback."""

import math
from functools import lru_cache
from threading import Lock

from .projects import ProjectError

_model_lock = Lock()


@lru_cache(maxsize=1)
def _model():
    from faster_whisper import WhisperModel

    return WhisperModel("medium", device="cpu", compute_type="int8", local_files_only=True)


def timed_words(segments, duration):
    """Keep source order. Join untimed tokens to a neighbour instead of inventing a time."""
    words = []
    pending = []
    for segment in segments:
        for word in segment.words or ():
            text = word.word.strip()
            if not text:
                continue
            if not math.isfinite(word.start) or not math.isfinite(word.end):
                raise ValueError("Invalid word time")
            if word.start >= duration or word.end < 0:
                continue
            start = max(float(word.start), words[-1]["end"] if words else 0)
            end = min(float(word.end), duration)
            if start >= end:
                pending.append(text)
                continue
            words.append({"start": start, "end": end, "text": " ".join([*pending, text])})
            pending.clear()
    if pending and words:
        words[-1]["text"] += " " + " ".join(pending)
    return words


def transcribe(samples, duration):
    # Consume the lazy iterator under the same lock as the expensive model load.
    with _model_lock:
        try:
            segments, _ = _model().transcribe(
                samples, language="ro", word_timestamps=True, vad_filter=True,
                condition_on_previous_text=False, beam_size=3,
            )
            return timed_words(segments, duration)
        except (ImportError, OSError, RuntimeError, ValueError) as error:
            raise ProjectError(503, "PROVIDER_UNAVAILABLE",
                               "Transcrierea locală nu este disponibilă. Verifică modelul medium.",
                               retryable=True) from error
