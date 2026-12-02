"""Generate one vertical Seedance story from reference photos, or resume a known job."""
import argparse
import base64
import io
import re
import sys
import time
from pathlib import Path

import httpx
from dotenv import load_dotenv
from PIL import Image, ImageOps

from app.services.video_config import OPENROUTER_MODEL, get_video_settings
from app.services.video_provider import OpenRouterProvider, VideoError


def image_reference(path: Path) -> dict:
    with Image.open(path) as source:
        image = ImageOps.exif_transpose(source).convert("RGB")
        image.thumbnail((1200, 1200))
        clean = Image.new("RGB", image.size)
        clean.paste(image)
        buffer = io.BytesIO()
        clean.save(buffer, format="JPEG", quality=90)
    encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
    return {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{encoded}"}}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--prompt-file", type=Path)
    parser.add_argument("--reference", type=Path, action="append", default=[])
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--submit", action="store_true", help="Submit one billable job.")
    action.add_argument("--resume", metavar="JOB_ID", help="Retrieve an existing job without submitting again.")
    args = parser.parse_args()
    if args.output.suffix.lower() != ".mp4" or args.output.exists() or not args.output.parent.is_dir():
        parser.error("Choose a new .mp4 file inside an existing directory.")
    if args.submit and (args.prompt_file is None or not 1 <= len(args.reference) <= 5):
        parser.error("Submitting requires a prompt file and 1–5 reference images.")
    if args.resume and not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", args.resume):
        parser.error("Invalid job ID.")
    load_dotenv(Path.cwd() / ".env")
    config = get_video_settings()
    if config.provider != "openrouter" or not config.key:
        parser.error("Set VIDEO_PROVIDER=openrouter and OPENROUTER_API_KEY in your local environment.")
    provider = OpenRouterProvider(config)
    with provider._client() as client:
        provider._check_key(client)
        job_id = args.resume
        if args.submit:
            prompt = args.prompt_file.read_text(encoding="utf-8").strip()
            if not prompt:
                parser.error("The prompt is empty.")
            response = client.post(provider.origin + "/api/v1/videos", json={
                "model": OPENROUTER_MODEL,
                "prompt": prompt,
                "input_references": [image_reference(path) for path in args.reference],
                "duration": 15,
                "resolution": "720p",
                "aspect_ratio": "9:16",
                "generate_audio": True,
            })
            response.raise_for_status()
            job_id = provider._task_id(response.json()["id"])
            print(f"Accepted job {job_id}. Use --resume {job_id} if interrupted.", flush=True)
        deadline = time.monotonic() + 1200
        while time.monotonic() < deadline:
            try:
                state = provider.get_status(job_id)
            except VideoError:
                time.sleep(20)
                continue
            if state["status"] == "failed":
                raise SystemExit("The provider ended this job without a video.")
            if state["status"] == "completed":
                temporary = args.output.with_suffix(".mp4.part")
                try:
                    provider.download_result(state["video"]["url"], temporary)
                    temporary.replace(args.output)
                finally:
                    temporary.unlink(missing_ok=True)
                print(f"Saved {args.output}")
                return
            time.sleep(20)
        raise SystemExit(f"Still pending. Retrieve job {job_id} with --resume.")


if __name__ == "__main__":
    try:
        main()
    except (httpx.HTTPError, OSError, VideoError, ValueError, KeyError):
        sys.exit("Could not complete the request. Check the provider activity before submitting again.")
