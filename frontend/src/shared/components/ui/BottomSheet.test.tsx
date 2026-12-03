import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { BottomSheet } from './BottomSheet'

function Example() {
  const [open, setOpen] = useState(false)
  return <><button onClick={() => setOpen(true)}>열기</button><BottomSheet isOpen={open} title="검증" onClose={() => setOpen(false)}><input aria-label="내용" /><button>마지막</button></BottomSheet></>
}

it('열릴 때 포커스를 옮기고 Tab을 가두며 닫힐 때 포커스·스크롤을 복원한다', () => {
  document.body.style.overflow = 'auto'
  render(<Example />)
  const trigger = screen.getByRole('button', { name: '열기' })
  trigger.focus()
  fireEvent.click(trigger)
  const close = screen.getByRole('button', { name: '닫기' })
  const last = screen.getByRole('button', { name: '마지막' })
  expect(close).toHaveFocus()
  expect(document.body.style.overflow).toBe('hidden')
  fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })
  expect(last).toHaveFocus()
  fireEvent.keyDown(window, { key: 'Tab' })
  expect(close).toHaveFocus()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(trigger).toHaveFocus()
  expect(document.body.style.overflow).toBe('auto')
})

it('겹친 시트는 맨 위 시트만 Escape로 닫고 마지막 시트까지 스크롤을 잠근다', () => {
  function Nested() {
    const [bottom, setBottom] = useState(true)
    const [top, setTop] = useState(true)
    return <><BottomSheet isOpen={bottom} title="아래" onClose={() => setBottom(false)}><button>아래 동작</button></BottomSheet><BottomSheet isOpen={top} title="위" onClose={() => setTop(false)}><button>위 동작</button></BottomSheet></>
  }
  render(<Nested />)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: '위' })).toBeNull()
  expect(screen.getByRole('dialog', { name: '아래' })).toBeTruthy()
  expect(document.body.style.overflow).toBe('hidden')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})
