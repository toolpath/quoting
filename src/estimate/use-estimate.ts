import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  fetchPartEstimate,
  savePartEstimate,
  setAssemblyQuantity as saveAssemblyQuantity,
  type EstimateStatePayload,
} from '../api'
import { bodyBlockOf, estimateResponseOf, OTHER_KEY, toBaselineLines } from './adapter'
import { resolveEstimate, resolveLines } from './domain'
import {
  withAddedLine,
  withConvertedLine,
  withDuplicatedLine,
  withLinePatch,
  withMovedLine,
  withoutUserLine,
} from './line-patch'
import { normalizeFeedOverride } from './feed-override'
import { newUserLine } from './user-line'
import { estimateStateFrom, pricingOf, settingsFromProfiles } from './profile-settings'
import { pruneProfileLinePatches } from './profile-line-items'
import {
  DEFAULT_SETTINGS,
  EMPTY_ESTIMATE_STATE,
  type EstimateState,
  type LinePatch,
  type ResolvedEstimate,
} from './types'

/** Long enough for a burst of typing to settle, short enough that nothing is lost on navigation. */
const SAVE_DEBOUNCE_MS = 600

/**
 * An edit waiting to be saved: the edit document, and how many assemblies are quoted where the
 * person changed that — never otherwise, since the document's quantity is the part's pieces.
 */
interface PendingEdit {
  state: EstimateState
  assemblyQuantity?: number | undefined
}

/** Whether two payloads say the same thing, byte for byte. */
const sameJson = (a: EstimateStatePayload | null, b: EstimateStatePayload): boolean =>
  a !== null && JSON.stringify(a) === JSON.stringify(b)

const withCurrentProfilePatches = (
  state: EstimateState,
  payload: EstimateStatePayload,
): EstimateState => {
  const patches = pruneProfileLinePatches(state.patches, payload.defaultLineItems ?? [])
  return patches === state.patches ? state : { ...state, patches }
}

/**
 * The estimate for one part: load it, resolve it, edit it, save it.
 *
 * Edits are applied locally and written back on a debounce rather than round-tripping each
 * keystroke. Typing a machining time re-totals the whole table as the character lands, which it
 * could not do if every edit waited on the server; the document is small and is replaced
 * wholesale, so a save that lands out of order cannot merge two edits into a state neither person
 * asked for — the last one wins, which is what a single editor expects anyway.
 *
 * The resolved estimate is memoized on the baseline and the state together, because resolving
 * walks the whole tree twice and the table re-renders on every keystroke.
 */
export const usePartEstimate = (
  partId: string,
  /** The part's assembly, whose quantity the quantity box sets. */
  assemblyId: string,
  /**
   * Bumped when what the part is priced with may have changed elsewhere — its quote's estimate
   * profile, say — so the payload is read again while the edits on screen are kept.
   */
  pricingVersion = 0,
  /**
   * The calculation the part's summary names (`resultsVersion`): another, and the estimate on
   * screen is of the last — read again, shown but not `current` meanwhile, so nothing is edited or
   * confirmed on it; the edits held are kept.
   */
  calculationKey = '',
) => {
  const [payload, setPayload] = useState<EstimateStatePayload | null>(null)
  const [state, renderState] = useState<EstimateState>(EMPTY_ESTIMATE_STATE)
  const stateRef = useRef(state)
  const setState = useCallback(
    (update: EstimateState | ((current: EstimateState) => EstimateState)) => {
      const next = typeof update === 'function' ? update(stateRef.current) : update
      stateRef.current = next
      renderState(next)
    },
    [],
  )
  const [feedOverride, setFeed] = useState<number | null>(null)
  const acknowledgedFeed = useRef<number | null>(null)
  const feedRequest = useRef(0)
  const feedPending = useRef(false)
  const accepting = useRef(true)
  /** How many assemblies are quoted, as on screen: what the quantity box edits. */
  const [assemblyQuantity, setAssemblyQuantity] = useState(1)
  /** Why the last save failed; a read leaves it, so it shows until a save goes through. */
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Which calculation the payload in hand was read for, and which one's read failed, and why. */
  const [loaded, setLoaded] = useState<{ partId: string; key: string } | null>(null)
  const [failed, setFailed] = useState<{ partId: string; key: string; message: string } | null>(
    null,
  )
  const current = loaded?.partId === partId && loaded.key === calculationKey
  const readError =
    failed?.partId === partId && failed.key === calculationKey ? failed.message : null
  /** Read again after a failed read. */
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  /** The pricing version the payload in hand was read at (below). */
  const loadedVersion = useRef(pricingVersion)
  /** Each read, numbered as it is made: only the newest's answer is taken, whichever lands last. */
  const readAsk = useRef(0)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const writeScope = useMemo(
    () => ({
      // A part or assembly of its own has writes of its own.
      key: `${partId}:${assemblyId}`,
      tail: Promise.resolve(true),
      count: 0,
      failures: 0,
      pending: null as PendingEdit | null,
      retry: null as PendingEdit | null,
      defaults: undefined as EstimateStatePayload['defaultLineItems'],
    }),
    [partId, assemblyId],
  )
  const scopeRef = useRef(writeScope)
  const feedScope = useRef(writeScope)
  useLayoutEffect(() => {
    scopeRef.current = writeScope
    accepting.current = true
    // A feed save belongs to the part, not to the calculation: another calculation landing leaves
    // it pending, and its answer still counts. Only another part drops it.
    if (feedScope.current !== writeScope) {
      feedScope.current = writeScope
      feedPending.current = false
    }
  }, [writeScope, calculationKey])

  const takeFeed = useCallback((next: EstimateStatePayload) => {
    if (!feedPending.current) {
      acknowledgedFeed.current = next.feedOverride ?? null
      setFeed(acknowledgedFeed.current)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    // This read is of the pricing as it stands too: the pricing re-read below need not follow it.
    loadedVersion.current = pricingVersion
    const asked = { partId, key: calculationKey }
    const ask = ++readAsk.current
    // A read is as fresh as the saves: only one begun and answered with no write in flight or made
    // between can overwrite what the page holds.
    const previousWrite = writeScope.tail
    const idleAtStart = writeScope.count === 0
    const quiet = () => idleAtStart && previousWrite === writeScope.tail
    setFailed(null)
    fetchPartEstimate(partId)
      .then((next) => {
        if (!cancelled && ask === readAsk.current) {
          setPayload(next)
          if (quiet()) {
            takeFeed(next)
          }
          // The edits held are the page's, sent or on their way: the server's stand behind them.
          if (
            quiet() &&
            writeScope.pending === null &&
            writeScope.retry === null &&
            writeScope.count === 0
          ) {
            setState(estimateStateFrom(next))
            setAssemblyQuantity(next.assemblyQuantity)
          } else {
            setState((current) => withCurrentProfilePatches(current, next))
          }
          setLoaded(asked)
          setFailed(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled && ask === readAsk.current) {
          setFailed({
            ...asked,
            message: err instanceof Error ? err.message : 'Could not load the estimate.',
          })
        }
      })
    return () => {
      cancelled = true
    }
    // A pricing version moving with the calculation is this read's; alone, it is the one below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partId, calculationKey, attempt])

  // Re-read the payload — the rates, material and machine — when the pricing may have moved,
  // leaving the edits alone: they are this page's, and a save of them may still be pending.
  // A re-read that says the same thing keeps the held payload, so nothing derived from it moves.
  // How many assemblies are quoted, and the pieces, are taken from it where they changed elsewhere
  // — the parts list, the assembly's page, a count — unless an edit of them is still to be saved.
  useEffect(() => {
    if (pricingVersion === loadedVersion.current) {
      return
    }
    loadedVersion.current = pricingVersion
    let cancelled = false
    const asked = { partId, key: calculationKey }
    const ask = ++readAsk.current
    // A read is as fresh as the saves: only one begun and answered with no write in flight or made
    // between can overwrite what the page holds.
    const previousWrite = writeScope.tail
    const idleAtStart = writeScope.count === 0
    const quiet = () => idleAtStart && previousWrite === writeScope.tail
    fetchPartEstimate(partId)
      .then((next) => {
        if (cancelled || ask !== readAsk.current) {
          return
        }
        setPayload((held) => (sameJson(held, next) ? held : next))
        if (quiet()) {
          takeFeed(next)
        }
        // As fresh a read as any: of the calculation as it stands.
        setLoaded(asked)
        setFailed(null)
        if (
          quiet() &&
          writeScope.pending === null &&
          writeScope.retry === null &&
          writeScope.count === 0
        ) {
          setAssemblyQuantity(next.assemblyQuantity)
          setState((current) =>
            withCurrentProfilePatches(
              current.quantity === next.quantity
                ? current
                : { ...current, quantity: next.quantity },
              next,
            ),
          )
        } else {
          setState((current) => withCurrentProfilePatches(current, next))
        }
      })
      .catch((err: unknown) => {
        if (!cancelled && ask === readAsk.current) {
          setFailed({
            ...asked,
            message: err instanceof Error ? err.message : 'Could not load the estimate.',
          })
        }
      })
    return () => {
      cancelled = true
    }
    // The calculation is read at its own change (above): here only as the pricing moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partId, pricingVersion])

  const enqueue = useCallback(
    (write: (active: () => boolean) => Promise<boolean>) => {
      // A write belongs to the part: another calculation landing leaves its answer to count.
      const active = () => scopeRef.current === writeScope
      writeScope.count++
      if (active()) {
        setSaving(true)
      }
      const settled = writeScope.tail.then(async () => {
        try {
          const saved = await write(active)
          if (!saved) {
            writeScope.failures++
          }
          return saved
        } finally {
          writeScope.count--
          if (writeScope.count === 0) {
            // Only what waited behind a profile change is pruned to its rows: later reads can
            // supply others.
            writeScope.defaults = undefined
            if (active()) {
              setSaving(false)
            }
          }
        }
      })
      writeScope.tail = settled
      return settled
    },
    [writeScope],
  )

  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timeoutRef.current)
    const pending = writeScope.pending ?? writeScope.retry
    if (!pending) {
      return writeScope.tail
    }
    writeScope.pending = null
    if (writeScope.retry === pending) {
      writeScope.retry = null
    }
    return enqueue(async (active) => {
      let assemblyQuantity = pending.assemblyQuantity ?? writeScope.retry?.assemblyQuantity
      writeScope.retry = null
      // A queued profile change may have replaced its applied rows while this document waited.
      const patches = writeScope.defaults
        ? pruneProfileLinePatches(pending.state.patches, writeScope.defaults)
        : pending.state.patches
      try {
        if (assemblyQuantity !== undefined) {
          await saveAssemblyQuantity(assemblyId, assemblyQuantity)
          assemblyQuantity = undefined
        }
        await savePartEstimate(partId, {
          patches,
          userLines: pending.state.userLines,
        })
        if (active()) {
          setError(null)
        }
        return true
      } catch (err) {
        writeScope.retry = { state: { ...pending.state, patches }, assemblyQuantity }
        if (active()) {
          setError(err instanceof Error ? err.message : 'Could not save the estimate.')
        }
        return false
      }
    })
  }, [assemblyId, enqueue, partId, writeScope])

  /** Freeze mutations while Confirm drains the writes already requested. */
  const settle = useCallback(
    async (freeze = false): Promise<boolean> => {
      if (freeze) {
        accepting.current = false
      }
      const earlierFailures = writeScope.failures
      // Queue the held edit first (this also stops its debounce timer), then follow the tail until
      // no write is added behind it.
      let tail = writeScope.pending || writeScope.retry ? flush() : writeScope.tail
      for (;;) {
        await tail
        if (writeScope.tail === tail) {
          break
        }
        tail = writeScope.tail
      }
      return writeScope.failures === earlierFailures && !writeScope.pending && !writeScope.retry
    },
    [flush, writeScope],
  )

  const resumeEditing = useCallback(() => {
    accepting.current = true
  }, [])

  const edit = useCallback(
    (update: (current: EstimateState) => EstimateState, assemblyQuantity?: number) => {
      if (!accepting.current || payload?.locked || !current) {
        return
      }
      const next = update(stateRef.current)
      if (next === stateRef.current) {
        return
      }
      setState(next)
      if (assemblyQuantity !== undefined) {
        setAssemblyQuantity(assemblyQuantity)
      }
      writeScope.pending = {
        state: next,
        assemblyQuantity: assemblyQuantity ?? writeScope.pending?.assemblyQuantity,
      }
      clearTimeout(timeoutRef.current)
      timeoutRef.current = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS)
    },
    [flush, payload?.locked, current, setState, writeScope],
  )

  // Leaving the page must not drop the last few hundred milliseconds of typing.
  useEffect(
    () => () => {
      clearTimeout(timeoutRef.current)
      void flush()
    },
    [flush],
  )

  /*
    What the part is priced with — its material, machine and its quote's estimate profile. A change to
    any of them arrives with the payload and re-prices the table without anything here having to
    notice which field moved.
  */
  const settings = useMemo(
    () =>
      payload ? settingsFromProfiles({ ...pricingOf(payload), feedOverride }) : DEFAULT_SETTINGS,
    [payload, feedOverride],
  )

  const baseline = payload?.baseline
  const sizeMm = payload?.sizeMm ?? null
  const stockPolicy = payload?.stock.policy ?? null
  const stockBodySizeMm = payload?.stockBodySizeMm ?? null
  const baselineLines = useMemo(() => {
    const response = estimateResponseOf(baseline)
    if (!response) {
      return []
    }
    // The quantity too: the stock line is priced for the whole run, so it moves with the input.
    // And the size, which is what that line weighs.
    return toBaselineLines(
      response,
      settings,
      state.quantity,
      sizeMm,
      bodyBlockOf({ stock: { policy: stockPolicy }, stockBodySizeMm }),
    )
  }, [baseline, sizeMm, stockPolicy, stockBodySizeMm, settings, state.quantity])

  const estimate: ResolvedEstimate | null = useMemo(
    () => (payload ? resolveEstimate(baselineLines, state, settings) : null),
    [payload, baselineLines, state, settings],
  )

  /**
   * Set or clear one field on several lines at once, as a single edit.
   *
   * One state update and one save, rather than one per line: a setup's checkbox reaches every
   * action under it, and the table should land in the new state in one step rather than flicker
   * through each row. The rules for what a value or `undefined` means are `withLinePatch`'s.
   */
  const patchLines = useCallback(
    (
      sourceKeys: ReadonlyArray<string>,
      field: keyof LinePatch,
      value: LinePatch[keyof LinePatch],
    ) => {
      edit((current) =>
        sourceKeys.reduce(
          (state, sourceKey) => withLinePatch(state, sourceKey, field, value),
          current,
        ),
      )
    },
    [edit],
  )

  /** Set or clear one field on one line. */
  const patchLine = useCallback(
    (sourceKey: string, field: keyof LinePatch, value: LinePatch[keyof LinePatch]) =>
      patchLines([sourceKey], field, value),
    [patchLines],
  )

  /**
   * Set how many assemblies are quoted. The estimate is priced at the part's pieces — that many
   * assemblies times its count per assembly — and only this sends the assembly's quantity.
   */
  const count = payload?.count ?? 1
  const setQuantity = useCallback(
    (quantity: number) => {
      if (payload?.locked) {
        return
      }
      const assemblies = Math.max(1, quantity)
      edit((current) => ({ ...current, quantity: assemblies * count }), assemblies)
    },
    [edit, count, payload?.locked],
  )

  /*
    The row actions below work on the lines as this edit's own state resolves them, not as the
    table last rendered them, so two edits in one render — two lines added at once, say — each
    see the other.
  */
  const linesOf = useCallback(
    (current: EstimateState) => resolveLines(baselineLines, current, settings),
    [baselineLines, settings],
  )

  const addUserLine = useCallback(
    (parentSourceKey: string) =>
      edit((current) =>
        withAddedLine(
          current,
          linesOf(current),
          crypto.randomUUID(),
          parentSourceKey,
          settings.setupChargePerSetup,
        ),
      ),
    [edit, linesOf, settings],
  )

  const removeUserLine = useCallback(
    (id: string) => edit((current) => withoutUserLine(current, linesOf(current), id)),
    [edit, linesOf],
  )

  const duplicateLine = useCallback(
    (sourceKey: string) =>
      edit((current) =>
        withDuplicatedLine(current, linesOf(current), sourceKey, () => crypto.randomUUID()),
      ),
    [edit, linesOf],
  )

  /** Switch a row between a time at a rate and a quantity at a price. */
  const convertLine = useCallback(
    (sourceKey: string) =>
      edit((current) => withConvertedLine(current, linesOf(current), baselineLines, sourceKey)),
    [edit, linesOf, baselineLines],
  )

  /** Move a row under another (null for the top level), before a line there or last. */
  const moveLine = useCallback(
    (sourceKey: string, parentSourceKey: string | null, beforeSourceKey: string | null) =>
      edit((current) =>
        withMovedLine(
          current,
          linesOf(current),
          baselineLines,
          sourceKey,
          parentSourceKey,
          beforeSourceKey,
        ),
      ),
    [edit, linesOf, baselineLines],
  )

  /**
   * Price the part at an estimate profile of its own, or (null) at its quote's again. Saved at once
   * rather than with the edits, and the answer re-prices the table, the edits on screen kept. True
   * once saved.
   */
  const setEstimateProfile = useCallback(
    (estimateProfileId: string | null): Promise<boolean> => {
      if (!accepting.current || payload?.locked || !current) {
        return Promise.resolve(false)
      }
      const prior =
        writeScope.pending || writeScope.retry || writeScope.count > 0
          ? flush()
          : Promise.resolve(true)
      return enqueue(async (active) => {
        if (!(await prior)) {
          return false
        }
        try {
          const next = await savePartEstimate(partId, { estimateProfileId })
          writeScope.defaults = next.defaultLineItems ?? []
          if (active()) {
            setPayload(
              (held) =>
                held && {
                  ...held,
                  estimateProfile: next.estimateProfile,
                  ownEstimateProfileId: next.ownEstimateProfileId,
                  ...(next.defaultLineItems === undefined
                    ? {}
                    : { defaultLineItems: next.defaultLineItems }),
                },
            )
            setState((state) => withCurrentProfilePatches(state, next))
            if (writeScope.pending) {
              writeScope.pending.state = withCurrentProfilePatches(writeScope.pending.state, next)
            }
            setError(null)
          }
          return true
        } catch (err) {
          if (active()) {
            setError(err instanceof Error ? err.message : 'Could not save the estimate profile.')
          }
          return false
        }
      })
    },
    [current, enqueue, flush, partId, payload?.locked, setState, writeScope],
  )

  const setFeedOverride = useCallback(
    (value: number | null) => {
      if (!accepting.current || payload?.locked || !current) {
        return
      }
      const normalized = normalizeFeedOverride(value)
      if (value !== null && normalized === null) {
        return
      }
      const request = ++feedRequest.current
      feedPending.current = true
      setFeed(normalized)
      const scope = writeScope
      const forThisPart = () => scopeRef.current === scope
      void enqueue(async () => {
        try {
          const next = await savePartEstimate(partId, { feedOverride: normalized })
          if (forThisPart()) {
            acknowledgedFeed.current = next.feedOverride ?? null
            if (request === feedRequest.current) {
              feedPending.current = false
              setFeed(acknowledgedFeed.current)
              setError(null)
            }
          }
          return true
        } catch (err) {
          if (forThisPart() && request === feedRequest.current) {
            feedPending.current = false
            setFeed(acknowledgedFeed.current)
            setError(err instanceof Error ? err.message : 'Could not save feed override.')
          }
          return false
        }
      })
    },
    [current, enqueue, partId, payload?.locked, writeScope],
  )

  const addToolCharges = useCallback(
    (charges: ReadonlyArray<{ key: string; name: string; price: number }>) => {
      edit((current) => {
        const existing = new Set(current.userLines.map((line) => line.fromTool))
        const userLines = [...current.userLines]
        for (const charge of charges) {
          if (existing.has(charge.key)) {
            continue
          }
          existing.add(charge.key)
          const line = newUserLine(crypto.randomUUID(), OTHER_KEY, userLines.length)
          userLines.push({
            ...line,
            fromTool: charge.key,
            patch: {
              ...line.patch,
              name: charge.name,
              quantity: 1,
              unitPrice: charge.price,
              totalScope: 'quote',
            },
          })
        }
        return userLines.length === current.userLines.length ? current : { ...current, userLines }
      })
    },
    [edit],
  )

  /**
   * Take a payload the server rewrote edits and all — an estimate made without the plan — as the
   * page's: its edits replace the ones on screen, and a save of the old ones still waiting is dropped,
   * or it would write them back.
   */
  const replacePayload = useCallback(
    (next: EstimateStatePayload) => {
      clearTimeout(timeoutRef.current)
      writeScope.pending = null
      writeScope.retry = null
      feedPending.current = false
      takeFeed(next)
      setPayload(next)
      setState(estimateStateFrom(next))
      setAssemblyQuantity(next.assemblyQuantity)
    },
    [setState, takeFeed, writeScope],
  )

  return {
    payload,
    setPayload,
    replacePayload,
    estimate,
    /** The payload in hand is of the calculation the summary names: false while it is read again. */
    current,
    /** Read it again, after a read failed (`error`). */
    retry,
    state,
    assemblyQuantity,
    error: error ?? readError,
    saving,
    patchLine,
    patchLines,
    addUserLine,
    removeUserLine,
    duplicateLine,
    convertLine,
    moveLine,
    setQuantity,
    setEstimateProfile,
    feedOverride,
    setFeedOverride,
    addToolCharges,
    resumeEditing,
    settle,
  }
}
