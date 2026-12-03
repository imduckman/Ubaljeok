import io
import struct

import pytest
from PIL import Image

from app.services.photo_processing import process_upload, UnsupportedImageError
from tests.sample_regions import GPS_PAJANG, PAJANG
from tests.test_photos import make_jpeg, recent, upload


@pytest.fixture()
def member(client, login):
    login(client, 'formatuser')
    group_id = client.post('/groups', json={'name': '형식 검증'}).json()['group']['id']
    return client, group_id


def encoded_photo(fmt, *, orientation=1):
    with Image.open(io.BytesIO(make_jpeg(GPS_PAJANG, recent()))) as image:
        exif = image.getexif()
        exif[274] = orientation
        out = io.BytesIO()
        image.save(out, fmt, exif=exif.tobytes())
        return out.getvalue()


@pytest.mark.parametrize('fmt', ['JPEG', 'PNG', 'WEBP'])
def test_formats_preserve_visit_metadata_and_strip_saved_exif(fmt):
    photo = process_upload(encoded_photo(fmt, orientation=6))
    assert photo.taken_at == recent()
    assert (photo.latitude, photo.longitude) == pytest.approx(GPS_PAJANG)
    with Image.open(io.BytesIO(photo.jpeg_bytes)) as image:
        assert image.format == 'JPEG'
        assert image.size == (24, 32)
        assert not image.getexif()


def test_png_exif_after_pixels_is_read_before_processing():
    raw = encoded_photo('PNG')
    chunks, exif_chunks = [], []
    offset = 8
    while offset < len(raw):
        length = struct.unpack('>I', raw[offset:offset + 4])[0]
        chunk = raw[offset:offset + length + 12]
        (exif_chunks if chunk[4:8] == b'eXIf' else chunks).append(chunk)
        offset += length + 12
    assert exif_chunks
    late_exif = raw[:8] + b''.join(chunks[:-1] + exif_chunks + chunks[-1:])
    photo = process_upload(late_exif)
    assert photo.taken_at == recent()
    assert (photo.latitude, photo.longitude) == pytest.approx(GPS_PAJANG)


@pytest.mark.parametrize('fmt', ['PNG', 'WEBP'])
def test_transparency_is_composited_on_white(fmt):
    out = io.BytesIO()
    Image.new('RGBA', (16, 16), (0, 0, 0, 0)).save(out, fmt)
    photo = process_upload(out.getvalue())
    with Image.open(io.BytesIO(photo.jpeg_bytes)) as image:
        assert min(image.getpixel((8, 8))) >= 250


def test_palette_transparency_is_composited_on_white():
    out = io.BytesIO()
    image = Image.new('P', (16, 16), 0)
    image.putpalette([0, 0, 0] * 256)
    image.save(out, 'PNG', transparency=0)
    photo = process_upload(out.getvalue())
    with Image.open(io.BytesIO(photo.jpeg_bytes)) as saved:
        assert min(saved.getpixel((8, 8))) >= 250


@pytest.mark.parametrize('fmt', ['PNG', 'WEBP'])
def test_animated_images_are_rejected(fmt):
    out = io.BytesIO()
    Image.new('RGB', (16, 16), 'red').save(
        out, fmt, save_all=True, append_images=[Image.new('RGB', (16, 16), 'blue')], duration=100, loop=0,
    )
    with pytest.raises(UnsupportedImageError):
        process_upload(out.getvalue())


@pytest.mark.parametrize('raw', [b'not an image', b'\x89PNG\r\n\x1a\ntruncated', b'RIFF\x00\x00\x00\x00WEBP'])
def test_damaged_images_are_rejected(raw):
    with pytest.raises(UnsupportedImageError):
        process_upload(raw)


@pytest.mark.parametrize('fmt', ['PNG', 'WEBP'])
def test_api_preserves_reward_and_rejects_duplicate_bytes(member, fmt):
    client, group_id = member
    raw = encoded_photo(fmt)
    first = upload(client, group_id, raw, filename=f'photo.{fmt.lower()}')
    assert first.status_code == 201, first.text
    body = first.json()
    assert body['photo']['rewardEligible'] is True
    assert body['settlement']['reward'] == 100
    again = upload(client, group_id, raw)
    assert again.status_code == 409
    assert again.json()['error']['code'] == 'DUPLICATE_PHOTO'


def test_different_formats_do_not_pay_same_visit_twice(member):
    client, group_id = member
    results = [upload(client, group_id, encoded_photo(fmt)).json() for fmt in ['JPEG', 'PNG', 'WEBP']]
    assert [r['settlement']['reward'] for r in results] == [100, 0, 0]
    assert len({r['visit']['id'] for r in results}) == 1
    assert client.get(f'/groups/{group_id}/wallet').json()['balance'] == 100


@pytest.mark.parametrize('fmt', ['PNG', 'WEBP'])
def test_manual_image_is_no_reward_and_downloads_as_clean_jpeg(member, fmt):
    client, group_id = member
    raw = make_jpeg(fmt=fmt)
    missing = upload(client, group_id, raw)
    assert missing.json()['error']['code'] == 'REGION_REQUIRED'
    response = upload(client, group_id, raw, region_code=PAJANG)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body['photo']['locationSource'] == 'manual'
    assert body['photo']['rewardEligible'] is False
    assert body['settlement']['reward'] == 0
    photo_id = body['photo']['id']
    downloaded = client.get(f'/photos/{photo_id}/file')
    assert downloaded.headers['content-type'] == 'image/jpeg'
    with Image.open(io.BytesIO(downloaded.content)) as image:
        assert image.format == 'JPEG'
        assert not image.getexif()
