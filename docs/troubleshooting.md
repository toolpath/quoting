# Troubleshooting

Find the words you see on screen, then do what the entry says. Search this site for the message:
each heading is the app's own words.

Entries marked **Running your own copy** are for a copy of the app you run yourself; on
[Toolpath's hosted app](hosted.md) they are Toolpath's to fix.

::: tip Try again can be billed
**Try again** sends the part to Toolpath again, which can be charged to your organization like any
new analysis or plan. So can **Apply** in Plan Part, and moving a part on from Plan Part with edits not yet applied, which applies them. No other move is billed.
:::

## Files and parts {#files-and-parts}

### That file is larger than 100 MB {#upload-refused}

The **Upload part** dialog stops at the first file it can't take and names it. Files before it are
already on the quote.

| What you see                                                        | What to do                                                                                                                                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "That file is larger than 100 MB."                                  | Export the part again with less detail, or send only the body you need.                                                                                                         |
| "Only CAD files can be added" when you drop files on the parts list | Drop a CAD file: .step, .stp, .x_t, .x_b, .xmt_txt, .xmt_bin, .sldprt, .catpart, .prt, .igs, .iges, .ipt, .par, .sat, .sab or .3dm.                                             |
| "Could not reach Toolpath to upload that file."                     | Try again in a moment. If it keeps happening, see [Toolpath is unreachable](#toolpath-unreachable).                                                                             |
| "Toolpath asked us to wait."                                        | Too many requests in the last minute. Wait a minute and upload again.                                                                                                           |
| Another sentence from Toolpath                                      | Toolpath could not take the file as it is. Export it again as STEP and upload that.                                                                                             |
| "Something went wrong. Try again." on a big file                    | **Running your own copy:** the web server in front of the app refused the upload. Raise its upload limit above 100 MB ([Before you go live](deployment.md#before-you-go-live)). |

### File not read {#file-not-read}

Toolpath could not read the file for its solid bodies. Hover the status for the reason.

| What you see                                                                | What to do                                                                                                                        |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| "Toolpath found no solid body in this file."                                | The file holds surfaces or a drawing only. Export solid bodies from your CAD and upload again.                                    |
| "This file has N distinct bodies. At most 100 can be quoted from one file." | Split the file, or export only the bodies you quote.                                                                              |
| Any other reason                                                            | Open the part's status menu and choose **Try again** (can be billed). If it fails again, export the file as STEP and upload that. |

### Not quoted, Not made {#not-quoted}

These belong to [files with several bodies](quote.md#multi-body).

| What you see                                                   | What it means, and what to do                                                                                   |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| "Not quoted"                                                   | The body is not marked as a part, so it is not planned, priced or quoted. Mark it in Plan Part.                 |
| "No part marked — choose parts"                                | No body of the file is marked. Mark at least one, or leave the file off with **No quote**.                      |
| "Not made"                                                     | The part is counted 0 in its assembly. Give it a count on the assembly's [Estimate](estimate.md#assembly) page. |
| "… is not priced until …, the body it is cut from, has a size" | Open the body it is cut from, so Toolpath measures it.                                                          |

### Stays on Analyzing…, Planning… or Calculating times… {#part-stuck}

The app follows Toolpath's work on a part only while its quote is open in a browser, so keep the
quote open while parts work.

| What you see                                                   | What to do                                                                                                                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Live updates stopped, so parts may look stuck."               | Press **Reload**. The parts show where they are now.                                                                                                                                  |
| Still the same after a reload, long after other parts finished | Check [Toolpath is unreachable](#toolpath-unreachable). Otherwise open the part's status menu and choose **Try again** (can be billed).                                               |
| Parts move on only after a reload, every time                  | **Running your own copy:** the web server in front of the app holds back live updates. Turn off buffering for `/api/events` ([Before you go live](deployment.md#before-you-go-live)). |

### Calculation failed, Analysis failed or Update failed {#part-failed}

Toolpath could not analyze or plan the part. Hover the status, or open the part, for the reason.

| What you see                                                                        | What to do                                                                                                                                           |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Analysis failed**                                                                 | Toolpath could not read the model. Choose **Try again** (can be billed). If it fails again, export the part as STEP and upload that.                 |
| **Calculation failed**                                                              | The plan or its machining times failed. Read the reason; choose **Try again** (can be billed).                                                       |
| **Update failed**: "The edited plan was not taken: …"                               | Your last edit could not be planned; the last price still stands. Open [Plan Part](plan-part.md#apply), change what the reason names, and **Apply**. |
| The reason says your organization is out of credits, or too many requests           | See [Out of Toolpath credits, or too many requests](#out-of-credit).                                                                                 |
| No **Try again** offered                                                            | Trying again can't help. Do what the reason says; see [Toolpath could not plan the part this way](#plan-refused).                                    |
| "A tool library in this part's tool crib could not be sent to Toolpath. Try again." | Choose **Try again**. If it repeats, upload the library again ([Tool Libraries](settings/tool-libraries.md#upload)).                                 |

### Out of Toolpath credits, or too many requests {#out-of-credit}

| What you see                                                                                                            | What to do                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Out of Toolpath usage credits or over the monthly spend limit: add credits or raise the limit in the Toolpath portal." | An admin of your organization adds credits or raises the spend limit on the [Billing](https://portal.toolpath.com/billing) page of the Toolpath portal; [Usage](https://portal.toolpath.com/usage) shows what was used. Then choose **Try again** on the part. |
| "Too many requests reached Toolpath this minute: wait a minute, then try again." or "Toolpath asked us to wait."        | Toolpath takes a limited number of requests a minute from each API key. Wait a minute, then choose **Try again**.                                                                                                                                              |

### Toolpath could not plan the part this way {#plan-refused}

Review Plan lists why, one line each, under "Toolpath could not plan the part this way:". Each line
says what to change. When trying again can't help, there is no **Try again** button: change what the
line names instead.

| What you see                                                                                          | What to do                                                                                          |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| "Toolpath was updated since this part was analyzed. Try again to analyze it again."                   | Choose **Try again** (can be billed).                                                               |
| "… is cut from …, which its setup doesn't reach: beyond its machine's max tilt, or on a vacuum table" | Move the feature to a setup that faces that way, or change the setup's machine or workholding.      |
| "This part doesn't fit inside its stock body…" or "…can't find its stock body…"                       | Choose another body as the part's stock, or remove it as stock, in [Plan Part](plan-part.md#stock). |
| "Toolpath now reads this part's file differently and can't find the part in it."                      | Upload the file again.                                                                              |
| "This part's saved plan can't be read."                                                               | Open Plan Part, set the plan up again, and **Apply**.                                               |
| "The setups change tool crib or machine speed, or repeat a direction, over 15 times."                 | Put setups with the same machine and tool crib next to each other.                                  |

### No tool in your libraries fits {#no-tool}

The part's tool crib has no tool for a feature, so Toolpath left it unmachined, or planned it with a
tool outside your libraries and flagged it.

| What you see                                                    | What to do                                                                                                                                                                 |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "No tool library. Add at least one to plan this part with."     | Add a library to the setup's **Tool Crib** in [Plan Part](plan-part.md#setups-and-frames).                                                                                 |
| "No library here supplies …: sizes come from the defaults of …" | Those tool types come from defaults. Add a library that has them, or accept the defaults.                                                                                  |
| "Meant for …" beside a library                                  | It is meant for another material. Pick one for the part's material.                                                                                                        |
| "No tool in your libraries fits" under **Not machined**         | Upload a [Fusion library](settings/tool-libraries.md#upload) with the tool, or widen a [built-in library's sizes](settings/tool-libraries.md#sizes), then **Apply** again. |

### The price looks too low {#price-low}

Look at **Not machined** on [Review Plan](review-plan.md#not-machined). Features Toolpath does not
machine are left out of the time and the price. Each reason says how to get it machined; the most
common are "No tool in your libraries fits" ([above](#no-tool)) and "Inside corner too tight"
(needs a smaller tool, or the corner is not machinable). Also check the part's
[material price](settings/materials.md#price) and your [rates](settings/estimates.md).

## Planning {#planning}

### Changed elsewhere: check your kept edits and apply again {#apply-refused}

**Apply** in Plan Part was refused. Your edits are kept until you apply or discard them.

| What you see                                                                | What to do                                                                                                                            |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| "Changed elsewhere: check your kept edits and apply again."                 | Someone changed the part in another window. Check your edits and press **Apply**.                                                     |
| "The part is still being read: apply again in a moment."                    | Wait for **Analyzing…** to finish, then **Apply**.                                                                                    |
| "… can't reach …: its machine tilts at most N°."                            | Pick a direction within the machine's **Max tilt**, or a machine that tilts further ([Machines](settings/machines.md#axes-and-tilt)). |
| "A plan holds at most N setups. Remove a setup first."                      | Remove a setup, or put its features in another.                                                                                       |
| "… is 3 axis. Make it 3+2, or use a setup held that way."                   | Change the setup's **Process Type**, or move the feature.                                                                             |
| "… is on a vacuum table, which doesn't tilt. Change its workholding first." | Change the setup's **Workholding** ([Plan Part](plan-part.md#workholding)).                                                           |
| "Fix the stock first"                                                       | The stock size can't be used. Correct it in [Stock](plan-part.md#stock).                                                              |

## Sending and getting paid {#sending}

### Move every part to Quote first {#cant-send}

A button on the quote document is greyed out. Hover it for the reason.

| What is greyed                                                                                                                          | Why, and what to do                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Customer link**, **Mark as Sent**: "Move every part to Quote first" ("Move every item to Quote first" once the quote has an assembly) | Some parts are still in Plan Part, Review Plan or Estimate. Move each one to Quote, or set it to **No quote** ([Move parts](quote.md#move-parts)).                         |
| "Pricing the parts…"                                                                                                                    | Wait a moment.                                                                                                                                                             |
| "Quote pricing is unavailable"                                                                                                          | Reload the page. If it stays, open each part so its machining times load.                                                                                                  |
| **Generate Quote**: "Every part is set to No quote"                                                                                     | Put a part back on the quote. With parts not yet approved it still opens, after asking.                                                                                    |
| **Export PDF**, **Email quote**                                                                                                         | No part is priced yet. **Email quote** is also greyed on a paid revision.                                                                                                  |
| **Packing slip**                                                                                                                        | Only a quote marked **Won** has one ([Sent, Won and Lost](quote-document.md#sent-won-lost)).                                                                               |
| **Send email** in the Email quote dialog                                                                                                | The reason shows under **To**: add the customer's email, sign off every part ("Sign off every item first" with an assembly), or [create a new revision](#revision-locked). |

### Change a sent quote's plan? {#unsend}

You changed something that changes what a sent quote offers: a plan, a count, a part added or
deleted. The app asks first, because the quote goes back to not sent. Confirm, then send the quote
again; or cancel to leave the sent quote as it is. "Quote not sent yet … Marking it sent emails
nothing" means **Mark Sent** records the status only: open the quote to email it.

### The email never arrived {#email-not-delivered}

| What you see                                                                                                                                                           | What to do                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Email isn’t set up on this server, so nothing is delivered: export the PDF and send it yourself." in **Email quote**, or "…so nothing was sent." after **Send email** | **Running your own copy:** set `EMAIL_DRIVER=postmark`, `POSTMARK_SERVER_TOKEN` and `EMAIL_FROM` (a sender Postmark has verified), and restart ([configuration](configuration.md#email)). Until then, export the PDF and send it yourself, or copy the [customer link](quote-document.md#customer-link). The quote is not marked Sent. |
| The quote shows **Sent**, but the customer has nothing                                                                                                                 | Check the address in [the customer's details](settings/customers.md#fields), then the customer's spam folder. Running your own copy: check the message in Postmark's activity log.                                                                                                                                                     |

You are told of payments and purchase orders by email too, at the **Email** of
[Account Settings](settings/account.md#business).

### Could not send the quote email {#email-failed}

| What you see                                                                           | What to do                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Add a customer email address before sending."                                         | Add an email to the customer ([Customers](settings/customers.md#fields)).                                                                                                                     |
| "That email address is not valid."                                                     | Correct the customer's email.                                                                                                                                                                 |
| "That quote is too large to email."                                                    | The PDF is over 15 MB. Send the customer link, or download the PDF and send it another way.                                                                                                   |
| "Could not reach the email service. Try again in a moment."                            | Try again. **Running your own copy:** check the server can reach Postmark.                                                                                                                    |
| "The email service refused the message (…)" or another sentence from the email service | **Running your own copy:** usually `EMAIL_FROM` is not a verified sender in Postmark, or the recipient has bounced before. Fix it in Postmark, then send again.                               |
| "Email sent, but its sent status could not be saved."                                  | The email went. Do not send it again. Reload the quote and press **Mark as Sent**.                                                                                                            |
| "Email sent, but this revision changed before its sent status was saved."              | The email went. Do not send it again. Reload the quote: if the revision you sent is still the open one, press **Mark as Sent**; if a newer one replaced it, the customer has the older quote. |

### Set up payments to take cards {#take-cards}

The **Card** box in the **Customer link** popover is greyed out: the app can't take card payments yet.
Customers can still order by purchase order.

- On [Toolpath's hosted app](hosted.md#payments): press **Set up payments** and finish Stripe's steps.
- **Running your own copy:** set `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` from your Stripe
  account and restart ([configuration](configuration.md#payments)).

### Online payment is not available for this quote {#customer-cant-pay}

Your customer sees this on their page when card payment isn't set up
([Set up payments to take cards](#take-cards)), or the order was already confirmed by purchase
order. They can still send a purchase order if **Purchase order** is ticked in the **Customer link**
popover.

Other things a customer may see on their page:

| What your customer sees                                                          | What to do                                                                        |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| "This quote has been revised since this link was sent. Ask for the current one." | Send them the newest revision's link.                                             |
| "This quote expired on …, so it can no longer be paid or ordered."               | Move the quote's **Expires** date, or send a new revision.                        |
| "This quote is being updated and cannot be paid right now."                      | A part was changed since the link was made. Move every part to Quote again.       |
| "This quote is no longer open."                                                  | The quote is marked **Lost**. Change its [status](quotes.md#status) to reopen it. |

### Payment link not valid {#customer-link}

Your customer opened the link and saw "Payment link not valid": the link does not point at a quote
on this app.

- Copy the link again from **Customer link** on the quote document and send that.
- **Running your own copy:** customer links are built on `APP_URL`. If the **Customer link** popover
  says "Customers can’t open the link until APP_URL is set to this app’s address.", set `APP_URL`
  to the address customers reach, such as `https://quotes.yourshop.com`, and restart
  ([Before you go live](deployment.md#before-you-go-live)). A link to `localhost` or an address
  inside your network opens nothing for a customer, so the popover shows no link until then.

### Confirm order is refused {#confirm-refused}

| What you see                                                                                | What to do                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "The quote’s prices changed after the customer ordered. Ask them for a new purchase order." | The purchase order is for an offer that has changed. Choose **Remove purchase order**, then send the customer the current link: they can't send a second one while this one stays. |
| "This quote is marked lost. Reopen it before confirming the order."                         | Change its [status](quotes.md#status) to reopen it, then choose **Confirm order**.                                                                                                 |
| "Every part needs to be signed off and priced before the order can be confirmed."           | Sign off and price every part, then choose **Confirm order**.                                                                                                                      |

### Stripe could not refund this payment {#refund-failed}

| What you see                                                           | What to do                                                                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| "Stripe could not refund this payment. Try again."                     | Try again. If it repeats, refund it in your Stripe dashboard.                                                |
| "This payment has already been refunded."                              | Nothing to do: reload the page.                                                                              |
| "Set STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY to refund payments." | **Running your own copy:** set both keys and restart.                                                        |
| A customer paid, but the quote does not show it                        | Reload. **Running your own copy:** register the Stripe webhook ([configuration](configuration.md#payments)). |

### Read-only · Revision N {#revision-locked}

Only the newest revision can be changed, and not once it is paid or its purchase order is confirmed.

| What you see                                             | What to do                                                                                                        |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| "Read-only · Revision N"                                 | A newer revision is open. Switch to it in the revision list at the top of the quote.                              |
| "Read-only · Revision N paid", "refunded" or "confirmed" | It stays a record of the order. Choose **Create new revision** to make changes ([Revisions](quote.md#revisions)). |
| "Read-only revision" on a greyed button                  | Same as above.                                                                                                    |

## Settings {#settings}

### A process uses it. Delete that process too, or keep it {#delete-refused}

| What you see                                                             | What to do                                                                                          |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| "A process uses it…" or "N processes use it…"                            | Deleting it deletes those processes too. Confirm, or keep it. Parts keep their settings either way. |
| "Keep at least one stock profile. Add another before deleting this one." | Add another stock setting first ([Stock](settings/stock.md)).                                       |
| "A quote is addressed to this customer. Delete it first."                | Delete that customer's quotes first, or keep the customer.                                          |
| "A … with that name already exists."                                     | Choose another name.                                                                                |

### That file is not a Fusion tool library {#library-upload}

| What you see                                                                 | What to do                                                                                                                                 |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| "That file is not a Fusion tool library." or "That file is not JSON."        | Export it again as **Fusion Tool Library (\*.json)** ([how](settings/tool-libraries.md#upload)). The zipped `.tools` file is not accepted. |
| "That file is larger than 100 MB." or "That library is larger than 67.1 MB." | Split the library in Fusion and upload the parts separately.                                                                               |
| "A tool library with that name already exists."                              | Give it another name, or use **Upload new version** on the existing one.                                                                   |
| "That file is the same as the library's latest version."                     | Nothing to do: you already have it.                                                                                                        |
| "Other tool libraries are uploading. Try again in a minute."                 | Wait a minute and upload again.                                                                                                            |

## Signing in and setup {#own-copy}

These are for a copy you run yourself. For signing in to Toolpath's hosted app, see
[Sign in](hosted.md#sign-in).

### The sign-in could not be checked {#sign-in-failed}

**Running your own copy.** Messages on the sign-in page, and what to do. The app's log has more:
see [When it does not work](sign-in.md#when-it-does-not-work).

| What you see                                                                                                 | What to do                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "The sign-in could not be checked. Try again."                                                               | Trying again won't help. Whoever runs the app checks `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and the redirect URI registered at the provider, and the log line `OIDC sign-in refused`. |
| "This account may not use this app. Sign in with another account, or ask whoever runs the app to let it in." | Add the address to `OIDC_ALLOWED_EMAILS` or its domain to `OIDC_ALLOWED_DOMAINS`, and restart. The provider must say the address is verified.                                         |
| "The sign-in took too long or was started in another browser. Try again."                                    | Start again in one tab of one browser, with cookies allowed. If it repeats, `APP_URL` must be the address in the browser.                                                             |
| "The sign-in was cancelled."                                                                                 | Sign in again. If it repeats, your provider's page says why.                                                                                                                          |
| "The sign-in service could not be reached. Try again in a moment."                                           | The server can't reach `OIDC_ISSUER`. Check the address and the network, then try again.                                                                                              |
| "Too many sign-ins from here. Try again in a few minutes."                                                   | Wait a few minutes.                                                                                                                                                                   |
| "The app is set up wrong, so nobody can sign in. Whoever runs it can find why in its logs."                  | Read the app's log for the reason.                                                                                                                                                    |
| "The sign-in did not finish. Try again."                                                                     | Try again; if it repeats, read the app's log.                                                                                                                                         |

### Wrong address {#open-access-address}

**Running your own copy.** The screen says "Open the app at its own address: the one APP_URL
names, or localhost." The app runs with no sign-in (`QUOTING_OPEN_ACCESS=true`), and then answers
only at `APP_URL`'s address and at `localhost`.

- Open the app at its `APP_URL` address, or at `localhost` on the machine it runs on.
- To use it from other computers, set `APP_URL` to the address they use, and restart. Behind a web
  server, pass the browser's `Host` header through. See [Open access](sign-in.md#open-access).

If your app signs people in and a page says "Sign in to see your quotes.", your session has ended:
reload and sign in.

### Not configured {#not-configured}

**Running your own copy.** The app can't serve anyone until its settings are fixed. Users can do
nothing here; whoever runs the app fixes it.

| What you see                                                                                | What to do                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "The API key this app is configured with is revoked" (or expired, or invalid)               | Make a new key on the [API Keys](https://portal.toolpath.com/keys) page of the Toolpath portal (an admin can, with **Regenerate key** or a new key). Set it as `TOOLPATH_API_KEY` and restart. |
| "This database holds more than one workspace…"                                              | Point the app at a database of its own (`DATABASE_NAME` or `DATABASE_URL`) and restart.                                                                                                        |
| "This server signs people in with a pasted Toolpath key, and this app has no page for one." | Set `TOOLPATH_API_KEY` and restart.                                                                                                                                                            |

### Toolpath is unreachable {#toolpath-unreachable}

The app is running but can't reach Toolpath. Press **Try again** in a minute.

**Running your own copy:** if it lasts, check that the server can reach `TOOLPATH_API_URL`
(`https://api.toolpath.com` unless set) through its network and firewall.

### The app’s server is unavailable {#server-unavailable}

The browser can't reach the app's own server, or the server can't reach its database. Toolpath is
not the cause. Check your internet connection and press **Try again**.

**Running your own copy:** check that the app is running (`docker compose ps`, or the process),
that Postgres is up, and the app's log for the reason. The app answers `/api/health` when it is up.
Once the database is back, the app connects to it again by itself: press **Try again**.

Other setup problems that stop the app starting are in the app's log, each naming the setting to
fix: see [configuration](configuration.md#required).
