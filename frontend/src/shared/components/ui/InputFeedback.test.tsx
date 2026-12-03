import { render, screen } from '@testing-library/react'
import { TextField } from './TextField'
import { CodeInput } from './CodeInput'

it('입력 오류는 alert로 알리고 입력 필드의 설명으로 연결한다', () => {
  render(<><TextField label="이름" errorMessage="이름을 확인하세요" /><CodeInput label="초대 코드" value="" onChange={() => {}} errorMessage="코드를 확인하세요" /></>)
  expect(screen.getAllByRole('alert')).toHaveLength(2)
  expect(screen.getByRole('textbox', { name: '이름' })).toHaveAccessibleDescription('이름을 확인하세요')
  expect(screen.getByRole('textbox', { name: '초대 코드' })).toHaveAccessibleDescription('코드를 확인하세요')
})
