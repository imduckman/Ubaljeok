import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import styles from './BottomSheet.module.css'

const openSheets: HTMLElement[] = []
let previousOverflow = ''

function focusableElements(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]')]
    .filter(element => !element.matches(':disabled') && element.tabIndex >= 0
      && !element.closest('[hidden], [aria-hidden="true"]')
      && getComputedStyle(element).display !== 'none' && getComputedStyle(element).visibility !== 'hidden')
}

interface BottomSheetProps {
  isOpen: boolean
  /** 문자열이 보통이고, 긴 이름만 줄이고 싶을 때는 요소를 넣을 수 있다. */
  title: ReactNode
  description?: string
  onClose: () => void
  children: ReactNode
}

export function BottomSheet({ isOpen, title, description, onClose, children }: BottomSheetProps) {
  const titleId = useId()
  const sheetRef = useRef<HTMLElement>(null)
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose }, [onClose])
  useEffect(() => {
    const sheet = sheetRef.current
    if (!isOpen || !sheet) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (openSheets.length === 0) previousOverflow = document.body.style.overflow
    openSheets.push(sheet)
    document.body.style.overflow = 'hidden'
    if (!sheet.contains(document.activeElement)) (focusableElements(sheet)[0] ?? sheet).focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (openSheets.at(-1) !== sheet || event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        closeRef.current()
      }
      if (event.key !== 'Tab') return
      const elements = focusableElements(sheet)
      const first = elements[0]
      const last = elements.at(-1)
      if (!first) { event.preventDefault(); sheet.focus(); return }
      const active = document.activeElement
      if (event.shiftKey && (active === first || active === sheet || !sheet.contains(active))) {
        event.preventDefault(); last?.focus()
      } else if (!event.shiftKey && (active === last || active === sheet || !sheet.contains(active))) {
        event.preventDefault(); first.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      const wasTop = openSheets.at(-1) === sheet
      const index = openSheets.indexOf(sheet)
      if (index >= 0) openSheets.splice(index, 1)
      if (openSheets.length === 0) document.body.style.overflow = previousOverflow
      if (wasTop && previousFocus?.isConnected) previousFocus.focus()
    }
  }, [isOpen])

  if (!isOpen) return null

  // 화면 맨 바깥(body)에 그려서, 어느 칸 안에서 열어도 지도·고정 영역보다 항상 위에 오게 한다.
  return createPortal(
    <div className={styles.backdrop} onClick={onClose}>
      <section
        ref={sheetRef}
        tabIndex={-1}
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <span className={styles.handle} aria-hidden="true" />
        <div className={styles.header}>
          <div className={styles.headerText}>
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            {description ? <p className={styles.description}>{description}</p> : null}
          </div>
          <button type="button" className={styles.close} onClick={onClose} aria-label="닫기">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {children}
      </section>
    </div>,
    document.body,
  )
}
