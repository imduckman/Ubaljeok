import { request } from './client'
afterEach(() => vi.unstubAllGlobals())
it('HTML 413도 크기 초과 오류로 처리한다', async () => {
 vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>large</html>', {status: 413})))
 await expect(request('/photos')).rejects.toMatchObject({status: 413, code: 'FILE_TOO_LARGE'})
})
