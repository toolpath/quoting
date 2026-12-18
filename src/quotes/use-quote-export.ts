import { useCallback, useEffect, useRef, useState } from 'react'
import {
  exportPackingSlip,
  fetchTemplates,
  type PackingSlipFile,
  type QuoteDetail,
  type QuoteTemplateSummary,
} from '../api'
import type { PackingSlipLayout } from './packing-slip-layout'

const useTemplateOptions = () => {
  const [templates, setTemplates] = useState<Array<QuoteTemplateSummary>>([])
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(
    () =>
      fetchTemplates().then(
        (next) => {
          setTemplates(next)
          setError(null)
        },
        (err: unknown) => {
          setError(err instanceof Error ? err.message : 'Could not load templates.')
        },
      ),
    [],
  )
  useEffect(() => {
    void reload()
  }, [reload])
  return { templates, error, reload }
}

/** One export drawn: the request it answers (`key`), and what came back so far. */
interface ExportRun<T> {
  key: string
  result: T | null
  error: string | null
  busy: boolean
}

/** The run's key while no export is wanted: no template yet, or the templates being managed. */
const NO_REQUEST = ''

export const useQuoteExport = <T>({
  quote,
  beforeExport,
  load,
}: {
  quote: QuoteDetail
  beforeExport: () => Promise<void>
  load: (quoteId: string, revisionId: string, templateId: string) => Promise<T>
}) => {
  const { templates, error: loadError, reload } = useTemplateOptions()
  const [templateId, setTemplateId] = useState('')
  const [managingTemplates, setManagingTemplates] = useState(false)
  const [run, setRun] = useState<ExportRun<T>>({
    key: NO_REQUEST,
    result: null,
    error: null,
    busy: false,
  })
  const prepare = useRef(beforeExport)
  useEffect(() => {
    prepare.current = beforeExport
  }, [beforeExport])
  const selected =
    templates.find((template) => template.id === templateId)?.id ??
    // Until someone picks: the one its estimate profile sends with, then the workspace's default.
    templates.find((template) => template.id === quote.templateId)?.id ??
    templates.find((template) => template.isDefault)?.id ??
    templates[0]?.id ??
    ''
  const requestKey =
    selected === '' || managingTemplates
      ? NO_REQUEST
      : JSON.stringify([quote.id, quote.revision.id, selected])

  // A new request starts from nothing; while none is wanted, what was drawn stays as it was.
  if (requestKey !== run.key) {
    setRun(
      requestKey === NO_REQUEST
        ? { ...run, key: NO_REQUEST }
        : { key: requestKey, result: null, error: null, busy: true },
    )
  }

  useEffect(() => {
    if (requestKey === NO_REQUEST) {
      return
    }
    const controller = new AbortController()
    const land = (outcome: Pick<ExportRun<T>, 'result'> | Pick<ExportRun<T>, 'error'>) => {
      if (!controller.signal.aborted) {
        setRun((current) => ({ ...current, ...outcome, busy: false }))
      }
    }
    void (async () => {
      try {
        await prepare.current()
        land({ result: await load(quote.id, quote.revision.id, selected) })
      } catch (err) {
        land({ error: err instanceof Error ? err.message : 'Could not render the export.' })
      }
    })()
    return () => controller.abort()
  }, [requestKey, selected, quote.id, quote.revision.id, load])

  const setError = useCallback(
    (error: string | null) => setRun((current) => ({ ...current, error })),
    [],
  )

  const closeTemplateManager = () => {
    void reload().then(() => setManagingTemplates(false))
  }

  return {
    templates,
    loadError,
    selected,
    setTemplateId,
    managingTemplates,
    setManagingTemplates,
    closeTemplateManager,
    result: run.result,
    error: run.error,
    setError,
    busy: run.busy,
  }
}

/** A won revision's packing slip, drawn for its preview, and again when the layout changes. */
export const usePackingSlip = (quoteId: string, revisionId: string, layout: PackingSlipLayout) => {
  const key = JSON.stringify([quoteId, revisionId, layout])
  // What came back, and for which slip: one drawn for another layout or revision is not shown.
  const [drawn, setDrawn] = useState<{
    key: string
    slip: PackingSlipFile | null
    error: string | null
  } | null>(null)
  useEffect(() => {
    let cancelled = false
    exportPackingSlip(quoteId, revisionId, layout).then(
      (next) => {
        if (!cancelled) {
          setDrawn({ key, slip: next, error: null })
        }
      },
      (err: unknown) => {
        if (!cancelled) {
          setDrawn({
            key,
            slip: null,
            error: err instanceof Error ? err.message : 'Could not render the packing slip.',
          })
        }
      },
    )
    return () => {
      cancelled = true
    }
  }, [key, quoteId, revisionId, layout])
  const current = drawn?.key === key ? drawn : null
  return {
    slip: current?.slip ?? null,
    error: current?.error ?? null,
    busy: current === null,
  }
}

export const useObjectUrl = (blob: Blob | null): string | null => {
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null)
  useEffect(() => {
    if (!blob) {
      return
    }
    const next = URL.createObjectURL(blob)
    // oxlint-disable-next-line react/set-state-in-effect -- the URL is a browser resource made here and revoked in this effect's cleanup, so the state that holds it can only be set here
    setPreview({ blob, url: next })
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return preview?.blob === blob ? preview.url : null
}
