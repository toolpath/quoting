// The home page's video: plays only the copy for the reader's colour scheme, never starts for a
// reader who asks for reduced motion, and pauses or plays on a click, Enter or Space.
// Without this script the poster shows.

const SELECTOR = '.home-screenshot video'
const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const isShown = (video: HTMLVideoElement): boolean => getComputedStyle(video).display !== 'none'

const labelFor = (video: HTMLVideoElement): string => {
  const action = video.paused ? 'Play' : 'Pause'
  return `${video.dataset.description ?? ''} (${action} the video)`
}

const play = (video: HTMLVideoElement): void => {
  video.play().catch(() => {
    // A browser that refuses to play shows the poster.
  })
}

const toggle = (video: HTMLVideoElement): void => {
  if (video.paused) {
    play(video)
  } else {
    video.pause()
  }
}

const prepare = (video: HTMLVideoElement): void => {
  if (video.dataset.ready === 'true') {
    return
  }
  video.dataset.ready = 'true'
  video.dataset.description = video.getAttribute('aria-label') ?? ''
  video.tabIndex = 0
  video.setAttribute('role', 'button')
  video.addEventListener('click', () => toggle(video))
  video.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      toggle(video)
    }
  })
  const relabel = (): void => video.setAttribute('aria-label', labelFor(video))
  video.addEventListener('play', relabel)
  video.addEventListener('pause', relabel)
  relabel()
}

const showRightCopy = (): void => {
  for (const video of document.querySelectorAll<HTMLVideoElement>(SELECTOR)) {
    prepare(video)
    if (!isShown(video)) {
      video.pause()
    } else if (!reducedMotion() && video.dataset.started !== 'true') {
      video.dataset.started = 'true'
      play(video)
    }
  }
}

let watching = false

/** Starts the home video and follows the theme switch. Safe to call on every page. */
export const setUpHomeVideo = (): void => {
  showRightCopy()
  if (watching) {
    return
  }
  watching = true
  new MutationObserver(() => {
    for (const video of document.querySelectorAll<HTMLVideoElement>(SELECTOR)) {
      video.dataset.started = 'false'
    }
    showRightCopy()
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
}
