r"""Render the C-WAGS secretary training deck as a narrated MP4.

This deliberately uses the same local method as the NDS instructional video:
rendered slide images, Edge neural speech, subtitle output, and FFmpeg.  It
does not connect to the production application and contains no real-entry data.

Example (PowerShell):
  py -3 scripts/render_secretary_training_video.py `
    --runtime 'E:\NDS Dogs\Instructional video\build\runtime'
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SLIDE_DIR = ROOT / '.codex-build' / 'secretary-training-video' / 'renders'
SOURCE_SCRIPT = ROOT / 'scripts' / 'build_secretary_training_video_deck.mjs'
OUTPUT_DIR = ROOT / 'docs' / 'training' / 'CWAGS_Trial_Secretary_Video'


def timestamp(seconds: float) -> str:
    milliseconds = round(seconds * 1000)
    return (
        f'{milliseconds // 3_600_000:02}:'
        f'{milliseconds // 60_000 % 60:02}:'
        f'{milliseconds // 1000 % 60:02},'
        f'{milliseconds % 1000:03}'
    )


def ffmpeg_duration(ffmpeg: str, audio: Path) -> float:
    result = subprocess.run(
        [ffmpeg, '-i', str(audio)], text=True, capture_output=True, check=False
    )
    match = re.search(r'Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)', result.stderr)
    if not match:
        raise RuntimeError(f'Could not determine duration of {audio.name}')
    hours, minutes, seconds = match.groups()
    return int(hours) * 3600 + int(minutes) * 60 + float(seconds)


def extract_scenes() -> list[dict[str, str]]:
    """Read title/narration from the already-reviewed deck source."""
    source = SOURCE_SCRIPT.read_text(encoding='utf-8')
    pattern = re.compile(
        r"title:\s*'(?P<title>[^']+)'[\s\S]*?"
        r"narration:\s*'(?P<narration>[^']+)'[\s\S]*?"
        r"imageFile:\s*'(?P<image>[^']+)'",
    )
    scenes = [match.groupdict() for match in pattern.finditer(source)]
    if len(scenes) < 1:
        raise RuntimeError('No reviewed deck scenes were found.')
    for index, scene in enumerate(scenes, start=1):
        slide = SLIDE_DIR / f'slide-{index:02}.png'
        if not slide.exists():
            raise FileNotFoundError(f'Missing rendered slide: {slide}')
        scene['slide'] = str(slide)
    return scenes


async def create_audio(scenes: list[dict[str, str]], voice: str) -> None:
    import edge_tts

    for index, scene in enumerate(scenes, start=1):
        audio = OUTPUT_DIR / 'audio-v3' / f'scene-{index:02}.mp3'
        if not audio.exists() or audio.stat().st_size == 0:
            if audio.exists():
                audio.unlink()
            print(f'Creating narration {index}/{len(scenes)}', flush=True)
            await edge_tts.Communicate(scene['narration'], voice=voice, rate='-6%').save(str(audio))
        scene['audio'] = str(audio)


def encode_video(scenes: list[dict[str, str]], ffmpeg: str) -> None:
    # A distinct cache prevents legacy 1080p scene files from being silently
    # concatenated into the 4K deliverable after a resolution upgrade.
    scene_dir = OUTPUT_DIR / 'scenes-v4-4k'
    videos: list[Path] = []
    captions: list[tuple[float, float, str]] = []
    cursor = 0.0

    for index, scene in enumerate(scenes, start=1):
        audio = Path(scene['audio'])
        duration = ffmpeg_duration(ffmpeg, audio) + 1.15
        scene['duration'] = duration
        output = scene_dir / f'scene-{index:02}.mp4'
        if not output.exists():
            print(f'Encoding scene {index}/{len(scenes)}', flush=True)
            command = [
                ffmpeg, '-y', '-loop', '1', '-i', scene['slide'], '-i', str(audio),
                '-filter_complex',
                # Render from a native 4K master.  This is deliberate: the
                # training video is intended for projection in a lecture room,
                # where a 1080p browser capture becomes visibly soft.
                ('[0:v]scale=3840:2160:force_original_aspect_ratio=decrease,'
                 'pad=3840:2160:(ow-iw)/2:(oh-ih)/2:color=0xfaf7f0,'
                 'fade=t=in:st=0:d=0.25,fade=t=out:st=' + f'{max(0, duration - .35):.2f}' + ':d=0.35[v]'),
                '-map', '[v]', '-map', '1:a', '-t', f'{duration:.2f}', '-r', '20',
                '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p',
                '-c:a', 'aac', '-b:a', '112k', '-af', 'loudnorm=I=-18:TP=-2:LRA=7',
                '-movflags', '+faststart', str(output),
            ]
            subprocess.run(command, check=True)
        videos.append(output)
        captions.append((cursor + .35, cursor + duration - .5, scene['narration']))
        cursor += duration

    concat = OUTPUT_DIR / 'scene-list.txt'
    concat.write_text(''.join(f"file '{path.as_posix()}'\n" for path in videos), encoding='utf-8')
    final_video = ROOT / 'docs' / 'training' / 'CWAGS_Trial_Secretary_Training_Video_v3_4K.mp4'
    subprocess.run(
        [ffmpeg, '-y', '-f', 'concat', '-safe', '0', '-i', str(concat), '-c', 'copy', '-movflags', '+faststart', str(final_video)],
        check=True,
    )
    srt = ROOT / 'docs' / 'training' / 'CWAGS_Trial_Secretary_Training_Video_v3_4K.srt'
    srt.write_text(
        '\n\n'.join(
            f'{number}\n{timestamp(start)} --> {timestamp(end)}\n{text}'
            for number, (start, end, text) in enumerate(captions, start=1)
        ),
        encoding='utf-8',
    )
    (OUTPUT_DIR / 'timeline.json').write_text(json.dumps(scenes, indent=2), encoding='utf-8')
    print(json.dumps({'video': str(final_video), 'subtitles': str(srt), 'seconds': round(cursor, 1)}), flush=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--runtime', type=Path, required=True, help='Folder containing edge_tts and imageio_ffmpeg.')
    parser.add_argument('--voice', default='en-CA-ClaraNeural')
    parser.add_argument('--audio-only', action='store_true')
    parser.add_argument('--encode-only', action='store_true')
    args = parser.parse_args()
    sys.path.insert(0, str(args.runtime))
    import imageio_ffmpeg

    OUTPUT_DIR.joinpath('audio-v3').mkdir(parents=True, exist_ok=True)
    OUTPUT_DIR.joinpath('scenes-v4-4k').mkdir(parents=True, exist_ok=True)
    scenes = extract_scenes()
    if not args.encode_only:
        asyncio.run(create_audio(scenes, args.voice))
    if not args.audio_only:
        for index, scene in enumerate(scenes, start=1):
            scene['audio'] = str(OUTPUT_DIR / 'audio-v3' / f'scene-{index:02}.mp3')
        encode_video(scenes, imageio_ffmpeg.get_ffmpeg_exe())


if __name__ == '__main__':
    main()
