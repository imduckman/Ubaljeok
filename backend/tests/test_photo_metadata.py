import io
import pytest
from PIL import Image
from datetime import timedelta
from types import SimpleNamespace
from app.services.photo_processing import _parse_taken_at, process_upload, UnsupportedImageError

def test_exif_offset_with_trailing_nul():
    exif = SimpleNamespace(get_ifd=lambda _: {0x9003:'2026:12:01 12:00:00',0x9011:'-05:00\x00'})
    assert _parse_taken_at(exif).utcoffset() == timedelta(hours=-5)


@pytest.mark.parametrize('metadata',[b'Exif\x00\x00bad tiff header', b'Exif\x00\x00II\x2a\x00\xff\xff\xff\xff'])
def test_corrupt_exif_does_not_escape_input_error_handling(metadata):
    source = io.BytesIO()
    Image.new('RGB',(16,16)).save(source,'JPEG',exif=metadata)
    try:
        photo = process_upload(source.getvalue())
    except UnsupportedImageError:
        return  # 손상 이미지로 거부하는 경우도 입력 오류 계약에 맞는다.
    assert photo.latitude is None and photo.longitude is None
    assert len(Image.open(io.BytesIO(photo.jpeg_bytes)).getexif()) == 0
