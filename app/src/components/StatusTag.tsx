import type { Status } from 'shared'
import { STATUS_LABEL, tone } from '../model.ts'
import ui from '../ui.module.css'

export function StatusTag({ status }: { status: Status }) {
  return <span className={`${ui.status} ${ui[tone(status)]}`}>{STATUS_LABEL[status]}</span>
}
