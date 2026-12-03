import { fireEvent, render, screen, within } from '@testing-library/react'
import { mockDiaryConfig, mockDiaryServer } from '../api/mock/mockDiary'
import { ApiError } from '../shared/types/api'
import { MemoryRouter } from 'react-router'
import { GroupContext, type GroupContextValue } from '../features/group/application/groupContext'
import type { DiaryJob } from '../features/video/domain/Video'
import { VideoPage } from './VideoPage'

const defaultGroup = { groupId: 101, name: '밥친구들', inviteCode: 'WK7Q2M', members: [] }

function renderPage(group = defaultGroup) {
  const value: GroupContextValue = {
    groups: [group],
    currentGroup: group,
    isLoading: false,
    loadErrorMessage: null,
    refreshGroups: async () => {},
    selectGroup: () => {},
    createGroup: async () => group,
    joinGroup: async () => group,
    leaveGroup: async () => {},
    deleteGroup: async () => {},
    groupNotice: null,
    clearGroupNotice: () => {},
  }
  return render(
    <MemoryRouter>
      <GroupContext.Provider value={value}>
        <VideoPage />
      </GroupContext.Provider>
    </MemoryRouter>,
  )
}

const photoButtons = () => screen.getAllByRole('button', { name: /사진(,|$)/ })

describe('VideoPage', () => {
  it('3장을 고르기 전에는 만들 수 없고, 처음 고른 사진이 대표가 된다', async () => {
    renderPage()
    expect(await screen.findByText('사진 고르기')).toBeTruthy()
    const makeButton = screen.getByRole('button', { name: '영상 만들기' }) as HTMLButtonElement
    expect(makeButton.disabled).toBe(true)
    expect(screen.getByText('사진을 3장 더 골라주세요')).toBeTruthy()

    const [first, second, third] = photoButtons()
    fireEvent.click(first)
    fireEvent.click(second)
    expect(screen.getByText('사진을 1장 더 골라주세요')).toBeTruthy()
    fireEvent.click(third)

    expect(makeButton.disabled).toBe(false)
    expect(screen.getByText('3장으로 영상을 만들어요')).toBeTruthy()
    expect(screen.getByRole('radio', { name: /^1\./ }).getAttribute('aria-checked')).toBe('true')
  })

  it('대표 사진을 바꾸고, 5장까지만 고를 수 있다', async () => {
    renderPage()
    await screen.findByText('사진 고르기')
    photoButtons().slice(0, 6).forEach((button) => fireEvent.click(button))
    expect(screen.getByText('5/5')).toBeTruthy()

    fireEvent.click(screen.getByRole('radio', { name: /^3\./ }))
    expect(screen.getByRole('radio', { name: /^3\./ }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('radio', { name: /^1\./ }).getAttribute('aria-checked')).toBe('false')
  })

  it('빠르게 연달아 눌러도 고른 사진이 모두 남는다', async () => {
    renderPage()
    await screen.findByText('사진 고르기')
    const buttons = photoButtons()
    ;[0, 4, 1, 2].forEach((index) => buttons[index].click())
    expect(await screen.findByText('4/5')).toBeTruthy()
  })

  it('스타일을 하나 고를 수 있다', async () => {
    renderPage()
    await screen.findByText('사진 고르기')
    expect(screen.getByRole('radio', { name: /드라마처럼/ }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('radio', { name: /영화처럼/ }))
    expect(screen.getByRole('radio', { name: /영화처럼/ }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('radio', { name: /드라마처럼/ }).getAttribute('aria-checked')).toBe('false')
  })

  it('장면·영상 제목·음악은 더 꾸미기 안에 접혀 있고, 고르면 만들기 요청에 함께 보낸다', async () => {
    const createJob = vi.spyOn(mockDiaryServer, 'createJob')
    renderPage({ ...defaultGroup, groupId: 303 })
    await screen.findByText('사진 고르기')

    const toggle = screen.getByRole('button', { name: /더 꾸미기/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByLabelText('영상 제목')).toBeNull()
    fireEvent.click(toggle)

    expect(screen.getByRole('radio', { name: /음악 없이/ }).getAttribute('aria-checked')).toBe('true')
    photoButtons().slice(0, 3).forEach((button) => fireEvent.click(button))
    fireEvent.change(screen.getByLabelText('어떤 장면을 만들까요?'), { target: { value: '골목을 천천히 걷는 장면' } })
    fireEvent.change(screen.getByLabelText('영상 제목'), { target: { value: '  행궁동 산책  ' } })
    expect(screen.getByText('10/80')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /기본 음악/ }))

    // 접어도 입력한 내용은 남고, 무엇을 넣었는지 보여준다
    fireEvent.click(toggle)
    expect(screen.getByText('장면·영상 제목·음악 입력함')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '영상 만들기' }))

    await screen.findByText('영상을 만들고 있어요')
    expect(createJob).toHaveBeenCalledWith(
      expect.objectContaining({ style: 'drama', prompt: '골목을 천천히 걷는 장면', caption: '행궁동 산책', music: 'default' }),
    )
    expect(createJob.mock.calls[0][0]).not.toHaveProperty('externalShareAccepted')
    createJob.mockRestore()
  })

  it('실제 AI 모드에서는 외부 전송에 동의해야 만들 수 있다', async () => {
    mockDiaryConfig.externalShareRequired = true
    const createJob = vi.spyOn(mockDiaryServer, 'createJob').mockRejectedValueOnce(new ApiError(503, 'VIDEO_UNAVAILABLE', 'x'))
    try {
      renderPage({ ...defaultGroup, groupId: 505 })
      await screen.findByText('사진 고르기')
      photoButtons().slice(0, 3).forEach((button) => fireEvent.click(button))
      const makeButton = screen.getByRole('button', { name: '영상 만들기' }) as HTMLButtonElement
      expect(await screen.findByText('외부 전송에 동의해 주세요')).toBeTruthy()
      expect(makeButton.disabled).toBe(true)

      fireEvent.click(screen.getByRole('checkbox', { name: /동의해요/ }))
      expect(makeButton.disabled).toBe(false)
      fireEvent.click(makeButton)
      expect(await screen.findByText('영상 만들기가 아직 준비되지 않았어요.')).toBeTruthy()
      expect(createJob).toHaveBeenCalledWith(expect.objectContaining({ externalShareAccepted: true, externalShareScope: 'all_photos' }))
    } finally {
      mockDiaryConfig.externalShareRequired = false
      createJob.mockRestore()
    }
  })

  it('서버에 영상 API가 아직 없으면(404) 서버 원문 대신 준비 중이라고 알린다', async () => {
    const createJob = vi.spyOn(mockDiaryServer, 'createJob').mockRejectedValueOnce(new ApiError(404, 'UNKNOWN', 'Not Found'))
    renderPage({ ...defaultGroup, groupId: 404 })
    await screen.findByText('사진 고르기')
    photoButtons().slice(0, 3).forEach((button) => fireEvent.click(button))
    fireEvent.click(screen.getByRole('button', { name: '영상 만들기' }))

    expect(await screen.findByText('영상 만들기는 아직 준비 중이에요. 열리면 바로 만들 수 있어요.')).toBeTruthy()
    expect(screen.queryByText('Not Found')).toBeNull()
    createJob.mockRestore()
  })

  it('만드는 중에 나갔다 돌아오면 진행 중인 작업을 이어서 보여준다', async () => {
    // 다른 테스트와 섞이지 않게 별도 그룹을 쓴다
    const group = { ...defaultGroup, groupId: 202 }
    await mockDiaryServer.createJob({ groupId: 202, photoIds: [20201, 20202, 20203], representativePhotoId: 20201, style: 'drama' })

    const first = renderPage(group)
    expect(await screen.findByText('영상을 만들고 있어요')).toBeTruthy()
    first.unmount()

    renderPage(group)
    expect(await screen.findByText('영상을 만들고 있어요')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '영상 만들기' })).toBeNull()
  })

  describe('지난 영상 일기', () => {
    const base: DiaryJob = {
      id: 1,
      groupId: 606,
      status: 'completed',
      mode: 'mock',
      style: 'cinematic',
      createdAt: '2026-11-20T10:00:00+09:00',
      updatedAt: '2026-11-20T10:05:00+09:00',
      errorCode: null,
      retryable: false,
      retryAfterSeconds: null,
      resultUrl: 'blob:done',
      caption: '행궁동 산책',
    }

    afterEach(() => vi.restoreAllMocks())

    it('지난 영상을 제목으로 보여주고, 누르면 완성 화면에서 제목과 함께 본다', async () => {
      vi.spyOn(mockDiaryServer, 'listJobs').mockResolvedValue([base, { ...base, id: 2, caption: '' }])
      renderPage({ ...defaultGroup, groupId: 606 })
      await screen.findByText('사진 고르기')

      const list = screen.getByRole('list')
      expect(within(list).getByText('행궁동 산책')).toBeTruthy()
      expect(within(list).getByText('영화처럼 영상')).toBeTruthy()

      fireEvent.click(within(list).getByText('행궁동 산책'))
      expect(await screen.findByText('영상 일기가 완성됐어요')).toBeTruthy()
      expect(screen.getByText('행궁동 산책')).toBeTruthy()
      expect(screen.getByLabelText('행궁동 산책 영상')).toBeTruthy()

      // 뒤로 가기는 직전 단계(고르기 화면)로
      fireEvent.click(screen.getByRole('button', { name: '영상 만들기 화면으로 돌아가기' }))
      expect(await screen.findByText('사진 고르기')).toBeTruthy()
    })

    it('영상 지우기는 한 번 더 묻고, 지우면 목록에서도 빠진다', async () => {
      vi.spyOn(mockDiaryServer, 'listJobs').mockResolvedValue([base])
      const deleteJob = vi.spyOn(mockDiaryServer, 'deleteJob').mockResolvedValue(undefined)
      renderPage({ ...defaultGroup, groupId: 606 })
      await screen.findByText('사진 고르기')

      fireEvent.click(screen.getByText('행궁동 산책'))
      fireEvent.click(await screen.findByRole('button', { name: '영상 지우기' }))
      const sheet = await screen.findByRole('dialog', { name: '이 영상을 지울까요?' })
      fireEvent.click(within(sheet).getByRole('button', { name: '지우기' }))

      expect(await screen.findByText('사진 고르기')).toBeTruthy()
      expect(deleteJob).toHaveBeenCalledWith(1)
      expect(screen.queryByText('행궁동 산책')).toBeNull()
    })

    it('끊겨서 실패한 영상은 새로 만들지 않고 이어서 확인한다', async () => {
      const failed = { ...base, status: 'failed' as const, resultUrl: null, errorCode: 'DOWNLOAD_FAILED', retryable: true }
      vi.spyOn(mockDiaryServer, 'listJobs').mockResolvedValue([failed])
      const resumeJob = vi.spyOn(mockDiaryServer, 'resumeJob').mockResolvedValue({ ...failed, status: 'editing', errorCode: null, retryable: false })
      const createJob = vi.spyOn(mockDiaryServer, 'createJob')
      renderPage({ ...defaultGroup, groupId: 606 })
      await screen.findByText('사진 고르기')

      fireEvent.click(screen.getByText('만들지 못했어요'))
      expect(await screen.findByText('완성된 영상을 가져오는 중에 끊겼어요.')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: '이어서 확인하기' }))

      expect(await screen.findByText('영상을 만들고 있어요')).toBeTruthy()
      expect(resumeJob).toHaveBeenCalledWith(1)
      expect(createJob).not.toHaveBeenCalled()
    })
  })
})
