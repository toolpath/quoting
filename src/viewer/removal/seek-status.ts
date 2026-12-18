const SHOW_DELAY_MS = 250
const SETTLE_DELAY_MS = 150
const MIN_VISIBLE_MS = 300

/**
 * Whether a seek is still being caught up with, published as it changes: the Material Removal
 * button's busy mark. Delays only feedback, never worker targets or geometry attachment.
 */
export class RemovalSeekStatus {
  private displayed = false
  private pending = false
  private visible = false
  private shownAt = 0
  private disposed = false
  private showTimer: ReturnType<typeof setTimeout> | null = null
  private hideTimer: ReturnType<typeof setTimeout> | null = null
  private readonly onStatus: (seeking: boolean) => void
  constructor(onStatus: (seeking: boolean) => void) {
    this.onStatus = onStatus
  }
  private publish(seeking: boolean) {
    if (!this.disposed && seeking !== this.displayed) {
      this.displayed = seeking
      this.onStatus(seeking)
    }
  }
  begin() {
    if (this.disposed) {
      return
    }
    this.pending = true
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer)
      this.hideTimer = null
    }
    if (!this.visible && this.showTimer === null) {
      this.showTimer = setTimeout(() => {
        this.showTimer = null
        if (!this.disposed && this.pending) {
          this.visible = true
          this.shownAt = performance.now()
          this.publish(true)
        }
      }, SHOW_DELAY_MS)
    }
  }
  settle() {
    if (this.disposed || !this.pending) {
      return
    }
    this.pending = false
    if (this.showTimer !== null) {
      clearTimeout(this.showTimer)
      this.showTimer = null
    }
    if (this.visible) {
      this.hideTimer = setTimeout(
        () => {
          this.hideTimer = null
          if (!this.disposed && !this.pending) {
            this.visible = false
            this.publish(false)
          }
        },
        Math.max(SETTLE_DELAY_MS, MIN_VISIBLE_MS - (performance.now() - this.shownAt)),
      )
    } else {
      this.publish(false)
    }
  }
  dispose() {
    this.disposed = true
    if (this.showTimer !== null) {
      clearTimeout(this.showTimer)
    }
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer)
    }
    this.showTimer = this.hideTimer = null
  }
}
