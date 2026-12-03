"""로컬 Compose 전용 Mock 왕복 검사. 외부 영상 생성 호출을 거부한다."""
import argparse
import io
import json
import secrets
import time
from pathlib import Path
from uuid import uuid4

import httpx
from PIL import Image, ImageDraw


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--base-url', default='http://localhost:18880')
    parser.add_argument('--output', type=Path, default=Path('/tmp/ubaljeok-video-smoke.mp4'))
    args = parser.parse_args()
    if not args.base_url.startswith(('http://localhost:', 'http://127.0.0.1:')):
        raise SystemExit('로컬 테스트 서버만 사용하세요.')
    with httpx.Client(base_url=args.base_url+'/api', timeout=30) as client:
        login_id = 'video' + secrets.token_hex(4)
        password = secrets.token_urlsafe(16)
        res = client.post('/auth/signup', json={'loginId':login_id,'password':password,'nickname':'영상 테스트'})
        res.raise_for_status()
        client.post('/auth/login', json={'loginId':login_id,'password':password}).raise_for_status()
        config = client.get('/diary/config').json()
        assert config['mode'] == 'mock' and config['available'], 'Mock 모드에서만 실행합니다.'
        res=client.post('/groups',json={'name':'영상 파이프라인 테스트'}); res.raise_for_status()
        group=res.json()['group']['id']
        ids=[]
        for index,color in enumerate(('#ffe4b8','#c7e9de','#f7c7df')):
            image=Image.new('RGB',(720,960),color)
            draw=ImageDraw.Draw(image)
            draw.rounded_rectangle((90,250,630,700),radius=60,fill='#fffaf1')
            draw.ellipse((180+index*40,350,350+index*40,520),fill='#eb729e')
            draw.text((170,580),f'UBALJEOK - MEMORY {index+1}',fill='#473b3c',font_size=26)
            buffer=io.BytesIO(); image.save(buffer,format='JPEG')
            res=client.post('/photos',data={'groupId':group,'regionCode':'4111156000'},files={'file':(f'memory-{index}.jpg',buffer.getvalue(),'image/jpeg')})
            res.raise_for_status();ids.append(res.json()['photo']['id'])
        body={'groupId':group,'photoIds':ids,'representativePhotoId':ids[1],'style':'cinematic','caption':'우리들의 발자국, 오늘의 추억','music':'default'}
        key=str(uuid4())
        res=client.post('/diary/jobs',json=body,headers={'Idempotency-Key':key});res.raise_for_status()
        job=res.json()['job']
        again=client.post('/diary/jobs',json=body,headers={'Idempotency-Key':key})
        assert again.json()['job']['id']==job['id']
        deadline=time.monotonic()+90
        states=[]
        while time.monotonic()<deadline:
            job=client.get(f'/diary/jobs/{job["id"]}').json()['job']
            if not states or states[-1]!=job['status']:states.append(job['status'])
            if job['status'] in ('completed','failed'):break
            time.sleep(1)
        assert job['status']=='completed',job
        file=client.get(f'/diary/jobs/{job["id"]}/file');file.raise_for_status()
        args.output.parent.mkdir(parents=True,exist_ok=True)
        args.output.write_bytes(file.content)
        ranged=client.get(f'/diary/jobs/{job["id"]}/file',headers={'Range':'bytes=0-63'})
        assert ranged.status_code==206 and len(ranged.content)==64
        with httpx.Client(base_url=args.base_url+'/api') as anonymous:
            assert anonymous.get(f'/diary/jobs/{job["id"]}/file').status_code==401
        # 로그인 비밀번호·쿠키는 출력하거나 파일에 보관하지 않는다.
        print(json.dumps({'groupId':group,'jobId':job['id'],'mode':job['mode'],'states':states,'bytes':len(file.content),'rangeStatus':ranged.status_code,'output':str(args.output)},ensure_ascii=False))

if __name__=='__main__':main()
