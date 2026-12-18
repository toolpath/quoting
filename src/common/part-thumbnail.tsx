import { CheckCircleIcon } from '@phosphor-icons/react'
import { Tooltip } from '@toolpath/ui'
import { useEffect, useState, type FC } from 'react'
import { fetchPartThumbnail } from '../api'

interface Props {
  name: string
  /** The part, so the tile can show what Toolpath rendered of it. Omitted where there is none. */
  partId?: string
  estimated: boolean
  /** Still waiting on machining times, which the badge shows as neither done nor pending. */
  analyzing?: boolean
  /**
   * Where the part stands (its state's kind), for a tile whose page follows it: the picture is asked
   * for when the tile appears and again each time the part moves on, with no timer. Absent, the
   * tile asks on a timer of its own.
   */
  analysis?: string | null
  /** For rows that already spell the state out in a Status column beside the tile. */
  hideStatus?: boolean
  /** For tiles standing alone, where nothing else on screen names the part. */
  showTooltip?: boolean
  className?: string
}

/**
 * One request per part, however many tiles ask for it.
 *
 * The same part appears in the dashboard's row, the quote's parts list and its own page header,
 * and a list re-renders on every keystroke in the search box — so the promise is cached by part
 * id rather than the fetch being repeated. The browser's HTTP cache would serve the repeats, but
 * this keeps them from being made at all.
 *
 * Only hits are kept. A part uploaded a moment ago may have no render yet, and "not yet" is not
 * an answer worth remembering — caching it would mean the picture never appeared, however long
 * the tab stayed open. Forgetting the miss lets the next look try again.
 *
 * Object URLs are never revoked. They are a handful of small images that live as long as the tab
 * does, and revoking one on unmount would break the copy of the same part still on screen
 * somewhere else.
 */
const thumbnails = new Map<string, Promise<string | null>>()

const thumbnailFor = (partId: string): Promise<string | null> => {
  const existing = thumbnails.get(partId)
  if (existing) {
    return existing
  }
  const pending = fetchPartThumbnail(partId)
    .then((blob) => (blob ? URL.createObjectURL(blob) : null))
    .catch(() => null)
  thumbnails.set(partId, pending)
  void pending.then((url) => {
    if (!url) {
      thumbnails.delete(partId)
    }
  })
  return pending
}

/** How long to wait before looking again, and how many times, while a part has no render yet. */
const RETRY_MS = 3000
const RETRY_LIMIT = 12

/**
 * How long each attempt waits: the interval, plus up to another one at random.
 *
 * The jitter is the point. Uploading a folder puts twenty of these tiles on screen at once, every
 * one of them with no render yet and every one of them retrying on the same clock — so they ask
 * in a burst, twenty requests at a time, against one API key that is already being asked for
 * machining times. Spreading each tile's next look over a window turns that burst into a trickle,
 * and no tile has to know the others exist.
 */
const retryDelay = (): number => RETRY_MS + Math.random() * RETRY_MS

/**
 * The part's picture, as soon as there is one.
 *
 * Asked for straight away and then again on a timer, because a part uploaded a moment ago has an
 * id before it has a render: the first look answers "not yet", and nothing else on the page is
 * going to say when that changes. Waiting on the part's analysis state was not enough — a part
 * nobody is polling never reports one, so the picture only appeared on the next page load.
 *
 * The timer stops the moment a picture arrives, and gives up after {@link RETRY_LIMIT} tries. A
 * render that has not appeared in half a minute is a render that failed, and a tile quietly
 * asking for it forever is worse than one that stays empty.
 *
 * The first look is immediate but the rest are jittered; see {@link retryDelay} for why a page of
 * tiles must not ask in unison.
 */
const useThumbnail = (
  partId: string | undefined,
  analysis: string | null | undefined,
): string | null => {
  const [src, setSrc] = useState<string | null>(null)
  const followed = analysis !== undefined

  // Another part, another picture: dropped while rendering, rather than in an effect after.
  const [srcFor, setSrcFor] = useState(partId)
  if (srcFor !== partId) {
    setSrcFor(partId)
    setSrc(null)
  }

  // Followed: ask when the tile appears and each time the part moves on, until it arrives.
  const hasSrc = src !== null
  useEffect(() => {
    if (!partId || !followed || hasSrc) {
      return
    }
    let cancelled = false
    void thumbnailFor(partId).then((url) => !cancelled && url && setSrc(url))
    return () => {
      cancelled = true
    }
  }, [partId, followed, analysis, hasSrc])

  useEffect(() => {
    if (!partId || followed) {
      return
    }
    let cancelled = false
    let attempts = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const look = () => {
      void thumbnailFor(partId).then((url) => {
        if (cancelled) {
          return
        }
        if (url) {
          setSrc(url)
          return
        }
        attempts += 1
        if (attempts < RETRY_LIMIT) {
          timer = setTimeout(look, retryDelay())
        }
      })
    }
    look()

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [partId, followed])

  return src
}

/**
 * The tile for a part: what Toolpath rendered of it.
 *
 * The picture comes from this app's own thumbnail proxy, which serves it with a year-long
 * `Cache-Control` — so a list of forty parts fetches forty images once and reads them from the
 * browser's cache after that.
 *
 * The render is ready as soon as the part is uploaded — well before its machining times are — so
 * a tile shows the part while the estimate is still being worked out. Until it arrives the tile
 * holds its space and shows nothing, which is the honest picture of a part nobody has seen yet.
 *
 * The badge is the part's state: priced, or waiting to be. It is the same fact the row's Status
 * column spells out, repeated here because on the dashboard the thumbnails are all there is — so
 * `hideStatus` is for the places that do say it in words, where a second copy is just noise.
 *
 * The name is always there for a screen reader. `showTooltip` puts it on screen too, for tiles
 * with no label beside them; the native `title` covers the rest, and the two are never both on.
 */
export const PartThumbnail: FC<Props> = ({
  name,
  partId,
  estimated,
  analyzing = false,
  analysis,
  hideStatus = false,
  showTooltip = false,
  className = 'size-10',
}) => {
  const src = useThumbnail(partId, analysis)

  const tile = (
    <div className="relative shrink-0" title={showTooltip ? undefined : name}>
      {/* Kept at its size whether or not there is a picture in it yet, so a list does not shift
          as the renders arrive. Empty rather than filled with a stand-in: a drawing of a cube is
          not this part, and a row that shows one for a moment and the real thing afterwards
          reads as two different parts. */}
      <div
        className={`grid place-items-center overflow-hidden rounded-md ${className}`}
        aria-hidden
      >
        {src ? <img src={src} alt="" className="size-full object-contain" /> : null}
      </div>
      {hideStatus ? null : analyzing ? (
        <span
          className="absolute -bottom-1 -right-1 size-4 animate-pulse rounded-full border-2 border-white bg-gray-100 dark:border-zinc-900 dark:bg-zinc-700"
          aria-hidden
        />
      ) : estimated ? (
        <CheckCircleIcon
          weight="fill"
          className="absolute -bottom-1 -right-1 size-4 rounded-full bg-white text-success dark:bg-zinc-900"
          aria-hidden
        />
      ) : (
        <span
          className="absolute -bottom-1 -right-1 size-4 rounded-full border-2 border-white bg-gray-100 dark:border-zinc-900 dark:bg-zinc-700"
          aria-hidden
        />
      )}
      {/* The status is dropped from the announcement too when the badge is gone: it is unsaid
          here because something else beside the tile is saying it. */}
      <span className="sr-only">
        {hideStatus
          ? name
          : `${name}: ${analyzing ? 'waiting on machining times' : estimated ? 'estimated' : 'pending'}`}
      </span>
    </div>
  )

  return showTooltip ? <Tooltip tip={name}>{tile}</Tooltip> : tile
}
