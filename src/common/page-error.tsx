import { Button } from '@toolpath/ui'
import type { FC, ReactNode } from 'react'
import { StatusPage } from './status-page'

/**
 * A page that cannot be shown, said the way the Portal says it.
 *
 * The whole window rather than a line of red text above nothing. A mistyped link and a deleted
 * quote both leave a person on a screen with no content on it at all, and a sentence floating at
 * the top of an empty page reads as a page that failed to finish loading — which is a different
 * situation and invites waiting for something that is not coming.
 *
 * Always a way onward. `Back to Dashboard` is a real anchor rather than a button that navigates,
 * so it can be middle-clicked and reads as an address in the status bar — which is worth having
 * on the one page whose whole subject is that an address was wrong. It loads the app rather than
 * routing within it, and there is nothing on this page to lose by that.
 */
const PageError: FC<{ title: string; children: ReactNode; actions?: ReactNode }> = ({
  title,
  children,
  actions,
}) => (
  <StatusPage>
    <StatusPage.Title>{title}</StatusPage.Title>
    <StatusPage.Message>{children}</StatusPage.Message>
    <StatusPage.Buttons>
      {actions}
      <Button asLink href="/" variant="secondary">
        Back to Dashboard
      </Button>
    </StatusPage.Buttons>
  </StatusPage>
)

/**
 * Nothing is here.
 *
 * A separate page from a failure, because the two call for different things from the person
 * reading them: a failure is worth trying again, and a URL that names nothing never will be —
 * offering a retry there is how somebody comes to press it four times.
 *
 * One short line under the heading. Guessing at why — mistyped, deleted, never existed — is a
 * paragraph that cannot be right about which one it was, and the heading has already said the
 * useful part.
 */
export const NotFoundPage: FC<{ title?: string; children?: ReactNode }> = ({
  title = 'Page not found',
  children = 'Nothing is at this address.',
}) => <PageError title={title}>{children}</PageError>

/**
 * Something went wrong reading this page, which may not be true a moment from now.
 *
 * The message is the server's own where there is one — "No such quote", "Could not reach the
 * server" — because it is more specific than anything this component could invent, and the button
 * beside it is the one thing worth doing about it.
 */
export const LoadErrorPage: FC<{ title: string; message: string; onRetry?: () => void }> = ({
  title,
  message,
  onRetry,
}) => (
  <PageError
    title={title}
    actions={
      onRetry ? (
        <Button variant="success" onClick={onRetry}>
          Try again
        </Button>
      ) : null
    }
  >
    <span role="alert">{message}</span>
  </PageError>
)
