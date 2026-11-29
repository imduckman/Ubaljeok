import { MUSIC_OPTIONS, type DiaryMusic } from '../domain/Video'
import styles from './Video.module.css'

const DESCRIPTIONS: Record<DiaryMusic, string> = {
  off: '사진과 자막만 담아요',
  default: '잔잔한 배경 음악을 깔아요',
}

interface MusicPickerProps {
  value: DiaryMusic
  onChange: (music: DiaryMusic) => void
}

/** 배경 음악 끄기 / 기본 음악. 기본은 끄기 */
export function MusicPicker({ value, onChange }: MusicPickerProps) {
  return (
    <div className={styles.styleGrid} role="radiogroup" aria-label="배경 음악">
      {MUSIC_OPTIONS.map((option) => {
        const isActive = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={isActive}
            className={`${styles.styleCard} ${isActive ? styles.styleCardActive : ''}`}
            onClick={() => onChange(option.value)}
          >
            <span className={styles.styleLabel}>{option.label}</span>
            <span className={styles.styleDescription}>{DESCRIPTIONS[option.value]}</span>
          </button>
        )
      })}
    </div>
  )
}
