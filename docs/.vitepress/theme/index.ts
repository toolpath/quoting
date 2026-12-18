import { inBrowser, type Theme } from 'vitepress'
import DefaultTheme from 'vitepress/theme'
import './brand.css'
import { setUpHomeVideo } from './home-video'

// After the page is drawn: two frames, so a page reached by a link has rendered.
const afterRender = (): void => {
  requestAnimationFrame(() => requestAnimationFrame(setUpHomeVideo))
}

// VitePress's own theme, in the green of the app's icon, with the home page's video.
const theme: Theme = {
  extends: DefaultTheme,
  enhanceApp: ({ router }) => {
    if (!inBrowser) {
      return
    }
    router.onAfterRouteChange = afterRender
    if (document.readyState === 'complete') {
      afterRender()
    } else {
      addEventListener('load', afterRender, { once: true })
    }
  },
}

export default theme
