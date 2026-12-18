import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, fetchPartEstimate, saveAssemblyOffers, savePartOffer } from '../../api'
import {
  edited,
  type AssemblyMember,
  type DeliveryMode,
  type MemberOffers,
  type PartOffer,
} from '../offer'
import { membersOf, offerFromPayload, type OptionsAssembly, type OptionsPart } from './options-view'

/**
 * The offers the quote page edits. An edit shows at once and its save follows: every save waits
 * for the one before it, and names the `revision` the last answer for its part returned.
 */

export const CHANGED_ELSEWHERE = 'Changed in another window'
const SAVE_FAILED = 'Could not save the options.'

export interface OfferActions {
  /** One part's offer edited. An edit that returns the same offer saves nothing. */
  changePart: (partId: string, change: (offer: PartOffer) => PartOffer) => void
  /** Every part of an assembly edited at once, with its delivery mode where that is set. */
  changeAssembly: (
    assemblyId: string,
    change: (members: Array<AssemblyMember>) => MemberOffers,
    mode?: DeliveryMode,
  ) => void
  /** The mode chosen, kept until the assembly's next save sends it. */
  chooseMode: (assemblyId: string, mode: DeliveryMode) => void
}

const isOfferChanged = (err: unknown): boolean =>
  err instanceof ApiError && err.status === 409 && err.body?.error === 'offer_changed'

const messageOf = (err: unknown): string =>
  err instanceof Error && err.message ? err.message : SAVE_FAILED

const assemblyOfPart = (assemblies: Array<OptionsAssembly>, partId: string) =>
  assemblies.find((assembly) => assembly.parts.some((part) => part.partId === partId))

const mapParts = (
  assemblies: Array<OptionsAssembly>,
  change: (part: OptionsPart, assembly: OptionsAssembly) => OptionsPart,
): Array<OptionsAssembly> =>
  assemblies.map((assembly) => {
    const parts = assembly.parts.map((part) => change(part, assembly))
    return parts.some((part, at) => part !== assembly.parts[at]) ? { ...assembly, parts } : assembly
  })

/** The assemblies with these parts' offers replaced; every other part keeps its identity. */
const withOffers = (assemblies: Array<OptionsAssembly>, offers: MemberOffers) =>
  mapParts(assemblies, (part) => {
    const offer = offers[part.partId]
    return offer && offer !== part.offer ? { ...part, offer } : part
  })

const withMode = (assemblies: Array<OptionsAssembly>, assemblyId: string, mode: DeliveryMode) =>
  assemblies.map((assembly) =>
    assembly.id === assemblyId && assembly.deliveryMode !== mode
      ? { ...assembly, deliveryMode: mode }
      : assembly,
  )

const changedOffers = (assembly: OptionsAssembly, asked: MemberOffers): MemberOffers =>
  Object.fromEntries(
    assembly.parts.flatMap((part) => {
      const offer = asked[part.partId]
      return offer && offer !== part.offer ? [[part.partId, offer]] : []
    }),
  )

export const usePartOffers = (loaded: Array<OptionsAssembly> | null, locked: boolean) => {
  const [assemblies, setAssemblies] = useState<Array<OptionsAssembly>>(loaded ?? [])
  const [notice, setNotice] = useState<string | null>(null)
  /** What is on screen, read by an edit made before the next render. */
  const shown = useRef(assemblies)
  /** The `revision` the last answer returned for each part; absent until one is stored. */
  const basedOn = useRef(new Map<string, number>())
  /** Modes chosen and not sent yet. */
  const unsavedModes = useRef(new Map<string, DeliveryMode>())
  /** Bumped when a part is read again, so a save queued before that is dropped. */
  const epochs = useRef(new Map<string, number>())
  const queue = useRef<Promise<void>>(Promise.resolve())

  const show = useCallback((next: Array<OptionsAssembly>) => {
    shown.current = next
    setAssemblies(next)
  }, [])

  // A new load replaces what is on screen in this render; the refs follow once it is committed.
  const [shownLoad, setShownLoad] = useState(loaded)
  if (shownLoad !== loaded) {
    setShownLoad(loaded)
    setAssemblies(loaded ?? [])
  }

  useEffect(() => {
    const next = loaded ?? []
    basedOn.current = new Map(
      next.flatMap((assembly) =>
        assembly.parts.flatMap((part) =>
          part.basedOn === null ? [] : [[part.partId, part.basedOn] as const],
        ),
      ),
    )
    unsavedModes.current.clear()
    shown.current = next
  }, [loaded])

  const epochOf = (partId: string): number => epochs.current.get(partId) ?? 0

  /** The answer for a part: its revision is kept, and it is shown unless typed over since. */
  const stored = useCallback(
    (answers: MemberOffers, sent: MemberOffers) => {
      for (const [partId, offer] of Object.entries(answers)) {
        basedOn.current.set(partId, offer.revision)
      }
      show(
        mapParts(shown.current, (part) => {
          const answer = answers[part.partId]
          return answer && part.offer === sent[part.partId] ? { ...part, offer: answer } : part
        }),
      )
    },
    [show],
  )

  /** A refused save: these parts are read again, and what was typed here is dropped. */
  const reload = useCallback(
    async (partIds: Array<string>) => {
      const payloads = await Promise.all(
        partIds.map(async (partId) => [partId, await fetchPartEstimate(partId)] as const),
      )
      const byPart = new Map(payloads)
      for (const [partId, payload] of payloads) {
        epochs.current.set(partId, epochOf(partId) + 1)
        if (payload.offer) {
          basedOn.current.set(partId, payload.offer.revision)
        }
      }
      show(
        mapParts(shown.current, (part, assembly) => {
          const payload = byPart.get(part.partId)
          return payload ? { ...part, offer: offerFromPayload(payload, !assembly.single) } : part
        }),
      )
    },
    [show],
  )

  /**
   * A save that did not land. The parts go back to what is stored, so the next edit starts from
   * there and is not refused for the same reason again.
   */
  const failed = useCallback(
    async (err: unknown, partIds: Array<string>) => {
      setNotice(isOfferChanged(err) ? CHANGED_ELSEWHERE : messageOf(err))
      await reload(partIds).catch(() => undefined)
    },
    [reload],
  )

  /** One save after another, so each names the revision the one before it returned. */
  const enqueue = useCallback(
    (offers: MemberOffers, send: () => Promise<MemberOffers>) => {
      const partIds = Object.keys(offers)
      const queuedAt = partIds.map(epochOf)
      const job = async () => {
        if (partIds.some((partId, at) => epochOf(partId) !== queuedAt[at])) {
          return
        }
        try {
          stored(await send(), offers)
          setNotice(null)
        } catch (err) {
          await failed(err, partIds)
        }
      }
      queue.current = queue.current.then(job)
    },
    [failed, stored],
  )

  const writeOf = (partId: string, offer: PartOffer) => ({
    offer,
    basedOn: basedOn.current.get(partId) ?? null,
  })

  const saveAssembly = useCallback(
    (assemblyId: string, offers: MemberOffers) => {
      enqueue(offers, async () => {
        const deliveryMode = unsavedModes.current.get(assemblyId)
        const answer = await saveAssemblyOffers(assemblyId, {
          ...(deliveryMode ? { deliveryMode } : {}),
          offers: Object.fromEntries(
            Object.entries(offers).map(([partId, offer]) => [partId, writeOf(partId, offer)]),
          ),
        })
        if (unsavedModes.current.get(assemblyId) === deliveryMode) {
          unsavedModes.current.delete(assemblyId)
        }
        return answer.offers
      })
    },
    [enqueue],
  )

  const changePart = useCallback<OfferActions['changePart']>(
    (partId, change) => {
      const assembly = assemblyOfPart(shown.current, partId)
      const part = assembly?.parts.find((candidate) => candidate.partId === partId)
      const asked = part ? change(part.offer) : null
      if (locked || !assembly || !part || asked === null || asked === part.offer) {
        return
      }
      const offer = edited(part.offer, () => asked)
      show(withOffers(shown.current, { [partId]: offer }))
      if (unsavedModes.current.has(assembly.id)) {
        saveAssembly(assembly.id, { [partId]: offer })
        return
      }
      enqueue({ [partId]: offer }, async () => ({
        [partId]: (await savePartOffer(partId, writeOf(partId, offer))).offer,
      }))
    },
    [enqueue, locked, saveAssembly, show],
  )

  const changeAssembly = useCallback<OfferActions['changeAssembly']>(
    (assemblyId, change, mode) => {
      const assembly = shown.current.find((candidate) => candidate.id === assemblyId)
      if (locked || !assembly) {
        return
      }
      const offers = changedOffers(assembly, change(membersOf(assembly)))
      const modeChanged = mode !== undefined && mode !== assembly.deliveryMode
      if (Object.keys(offers).length === 0 && !modeChanged) {
        return
      }
      if (modeChanged) {
        unsavedModes.current.set(assemblyId, mode)
      }
      show(
        withOffers(modeChanged ? withMode(shown.current, assemblyId, mode) : shown.current, offers),
      )
      saveAssembly(assemblyId, offers)
    },
    [locked, saveAssembly, show],
  )

  const chooseMode = useCallback<OfferActions['chooseMode']>(
    (assemblyId, mode) => {
      if (locked) {
        return
      }
      unsavedModes.current.set(assemblyId, mode)
      show(withMode(shown.current, assemblyId, mode))
    },
    [locked, show],
  )

  const actions = useMemo<OfferActions>(
    () => ({ changePart, changeAssembly, chooseMode }),
    [changePart, changeAssembly, chooseMode],
  )

  return { assemblies, notice, actions }
}
