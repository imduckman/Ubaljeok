"""선택 순서 유지, 세로 720p·30fps·faststart MP4. shell 실행/사용자 filter 삽입 없음."""
import json
import math
import os
import subprocess
import textwrap
import time
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from app.services.video_provider import VideoError


# Length of each still and filters applied after normalizing to 720×1280.
PHOTO_LENGTHS = {"drama": "2.7", "animation": "1.45", "cinematic": "2", "funny": "1.1"}
STYLE_FILTERS = {
    "drama": "eq=contrast=0.94:brightness=0.035:saturation=0.87,fade=t=in:d=0.36",
    "animation": "eq=contrast=1.10:saturation=1.32",
    "cinematic": "eq=contrast=1.12:saturation=0.92,vignette=PI/6",
    # Snap in and out on the beat. Use the source frame at each step, including in the AI clip.
    "funny": "zoompan=z='if(lt(mod(on,24),8),1.35,1)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=720x1280:fps=30",
}


def run_ffmpeg(args: list[str], *, timeout: int = 180):
    try:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-protocol_whitelist", "file,pipe", *args],
                       check=True, capture_output=True, timeout=timeout)
    except (OSError, subprocess.SubprocessError):
        raise VideoError("EDIT_FAILED") from None


def probe(path: Path) -> dict:
    try:
        result = subprocess.run(["ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe", "-show_streams", "-show_format",
                                 "-of", "json", str(path)], capture_output=True, check=True, timeout=15)
        data = json.loads(result.stdout)
        streams = data["streams"]
        video = next(s for s in streams if s["codec_type"] == "video")
        duration = float(data["format"]["duration"])
        if not math.isfinite(duration) or not 0 < duration <= 30 or video["codec_name"] != "h264":
            raise ValueError()
        return data
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, StopIteration):
        raise VideoError("EDIT_FAILED") from None


def edit_diary(photos: list[Path], representative_index: int, ai_clip: Path | None,
               caption: str, music: str, directory: Path, *, style: str = "natural", whole_story: bool = False) -> Path:
    deadline = time.monotonic() + 180
    def encode(args):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise VideoError("EDIT_FAILED")
        run_ffmpeg(args, timeout=remaining)
    scale = "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:color=0xfaf7ef,setsar=1,fps=30,format=yuv420p"
    look = STYLE_FILTERS.get(style)
    video_filter = f"{scale},{look},setsar=1,format=yuv420p" if look else scale
    joined = directory / "joined.mp4"
    if whole_story:
        if ai_clip is None:
            raise VideoError("EDIT_FAILED")
        encode(["-i", str(ai_clip), "-vf", scale, "-an", "-c:v", "libx264",
                "-preset", "ultrafast", "-threads", "1", str(joined)])
    else:
        for index, photo in enumerate(photos):
            animated = index == representative_index and ai_clip is not None
            inputs = ["-i", str(ai_clip)] if animated else ["-loop", "1", "-i", str(photo)]
            length = ("3" if style == "funny" else "5") if index == representative_index else PHOTO_LENGTHS.get(style, "2")
            encode([*inputs, "-t", length, "-vf", video_filter,
                        "-an", "-c:v", "libx264", "-preset", "ultrafast", "-threads", "1",
                        str(directory / f"segment-{index}.mp4")])
        concat = directory / "segments.txt"
        concat.write_text("\n".join(f"file 'segment-{i}.mp4'" for i in range(len(photos))))
        encode(["-f", "concat", "-safe", "1", "-i", str(concat), "-c", "copy", str(joined)])
    duration = float(probe(joined)["format"]["duration"])
    inputs = ["-i", str(joined)]
    output = directory / "result.mp4"
    filters: list[str] = []
    if caption:
        layer = Image.new("RGBA", (720, 1280), (0, 0, 0, 0))
        draw = ImageDraw.Draw(layer)
        candidates = [os.getenv("VIDEO_FONT_PATH", ""),
            "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
            "/System/Library/Fonts/AppleSDGothicNeo.ttc"]
        font_path = next((p for p in candidates if p and Path(p).is_file()), None)
        if not font_path:
            raise VideoError("EDIT_FAILED")
        font = ImageFont.truetype(font_path, 34)
        label = "\n".join(textwrap.wrap(" ".join(caption.split()), 22))
        draw.rounded_rectangle((28, 1000, 692, 1250), radius=20, fill=(0, 0, 0, 170))
        draw.multiline_text((360, 1120), label, font=font, anchor="mm", align="center", fill="white", spacing=10)
        layer.save(directory / "caption.png")
        inputs += ["-loop", "1", "-i", str(directory / "caption.png")]
        filters = ["-filter_complex", "[0:v][1:v]overlay=0:0:shortest=1[v]", "-map", "[v]"]
    else:
        filters = ["-map", "0:v:0"]
    if music == "default":
        # 직접 합성한 짧은 배경음. 외부 음원·라이선스 의존 없음.
        audio_index = 2 if caption else 1
        inputs += ["-f", "lavfi", "-i", f"sine=frequency=261.63:duration={duration}:sample_rate=44100"]
        audio = ["-map", f"{audio_index}:a:0", "-af", "volume=0.07,afade=t=in:d=1,afade=t=out:st=" + str(max(0, duration-1)) + ":d=1", "-c:a", "aac"]
    else:
        audio = ["-an"]
    encode([*inputs, *filters, *audio, "-t", str(duration), "-c:v", "libx264", "-preset", "fast",
                "-threads", "1", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(output)])
    probe(output)
    return output
