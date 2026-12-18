import { XIcon } from '@phosphor-icons/react'
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from '@stripe/react-stripe-js'
import { loadStripe, type Stripe } from '@stripe/stripe-js'
import { Button, IconButton } from '@toolpath/ui'
import { useCallback, useEffect, useMemo, useState, type FC } from 'react'

/**
 * Stripe.js, loaded once per publishable key and shared by every form that mounts after.
 *
 * `loadStripe` adds the script to the page and resolves to the `Stripe` object; calling it again
 * for the same key would be a second script tag and a second object. A map rather than a single
 * memo because the key is a fact about the deployment and could, in principle, differ between two
 * links opened in one session.
 */
const stripeByKey = new Map<string, Promise<Stripe | null>>()

const stripeFor = (publishableKey: string): Promise<Stripe | null> => {
  let loading = stripeByKey.get(publishableKey)
  if (!loading) {
    loading = loadStripe(publishableKey)
    stripeByKey.set(publishableKey, loading)
  }
  return loading
}

interface CheckoutModalProps {
  publishableKey: string
  /** Opens the Checkout Session and hands back its client secret, which the form mounts on. */
  fetchClientSecret: () => Promise<string>
  /** The form finished — the payment went through, as far as the browser can tell. */
  onComplete: () => void
  onClose: () => void
}

/**
 * The card form: Stripe's embedded Checkout, in a panel over the page.
 *
 * The same shape the Toolpath frontend uses to take a payment — Stripe's own form inside the
 * app's own overlay — rather than a form of this app's own built on Stripe Elements. Stripe draws
 * the fields, handles 3-D Secure, and never lets a card number reach this page, which is what
 * keeps the app out of PCI scope. The overlay is this app's: the scrim, the close button, and the
 * error state for when the session could not be opened.
 *
 * Not the shared `Modal`. That one is a titled form with a submit and a cancel; this one has
 * Stripe's own button in it and needs no title over Stripe's own heading. The panel is white in
 * both themes because the form inside it is: embedded Checkout takes its colours from the Stripe
 * Dashboard rather than from the page, and has no dark mode to match.
 */
export const CheckoutModal: FC<CheckoutModalProps> = ({
  publishableKey,
  fetchClientSecret,
  onComplete,
  onClose,
}) => {
  const stripe = useMemo(() => stripeFor(publishableKey), [publishableKey])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  /*
    Stripe calls this once, when the form mounts, and shows nothing until it resolves. A refusal
    is caught here so the panel can say why — the form itself would show an empty frame — and
    rethrown so Stripe knows there is no session to mount.
  */
  const fetchSecret = useCallback(async () => {
    try {
      return await fetchClientSecret()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the payment.')
      throw err
    }
  }, [fetchClientSecret])

  // Read once by the provider when it mounts; a new object on every render would be ignored, so
  // it is built once and the callbacks it holds are the stable ones above.
  const options = useMemo(
    () => ({ fetchClientSecret: fetchSecret, onComplete }),
    [fetchSecret, onComplete],
  )

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-gray-900/50 p-4 backdrop-blur-sm dark:bg-black/70"
      onMouseDown={(event) => {
        // Only a press on the backdrop itself: one inside the dialog bubbles up here too.
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Pay"
        className="relative mx-auto my-8 w-full max-w-md rounded-2xl bg-white p-2 pt-12 shadow-xl"
      >
        <div className="absolute right-3 top-3">
          <IconButton
            aria-label="Close"
            variant="muted"
            size="lg"
            onClick={onClose}
            className="dark:!text-gray-500 dark:hover:!bg-gray-100 dark:hover:!text-gray-700"
          >
            <XIcon weight="bold" />
          </IconButton>
        </div>
        {error ? (
          <div className="px-4 pb-4 text-center">
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
            <div className="mt-3">
              <Button variant="secondary" onClick={onClose}>
                Close and try again
              </Button>
            </div>
          </div>
        ) : (
          <EmbeddedCheckoutProvider stripe={stripe} options={options}>
            <EmbeddedCheckout />
          </EmbeddedCheckoutProvider>
        )}
      </div>
    </div>
  )
}
