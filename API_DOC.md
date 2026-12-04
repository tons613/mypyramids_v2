# Pyramids Diagnostics API

Base URL: `http://localhost:8000` (development) or the deployed API URL.

## Response contract

JSON endpoints return:

```json
{ "success": true, "msg": "Success", "data": {} }
```

Errors use the same envelope with `success: false`, a useful `msg`, and `data.detail`.

Send `Authorization: Bearer <access_token>` on authenticated endpoints.

## Authentication

| Method | Endpoint                    | Auth | Purpose                             |
| ------ | --------------------------- | ---- | ----------------------------------- |
| POST   | `/auth/createuser`          | No   | Create a user                       |
| POST   | `/auth/send-otp`            | No   | Send phone verification code        |
| POST   | `/auth/social_login`        | Yes  | Create/link the account for a social sign-in |
| POST   | `/auth/loginwithphone`      | No   | Resolve a phone number to an email  |
| POST   | `/auth/get_user_with_phone` | No   | Get a minimal user profile by phone |
| POST   | `/auth/create_patial_user`  | No   | Create a partial user               |
| PUT    | `/auth/verify_phone`        | Yes  | Verify/update phone                 |
| PUT    | `/auth/add_profile`         | Yes  | Complete a profile                  |
| PUT    | `/auth/add_profile/doc`     | Yes  | Complete a provider profile         |
| POST   | `/auth/admin/login`         | No   | Sign in to the admin API            |
| POST   | `/auth/admin/logout`        | Admin bearer token | Revoke the current admin token |
| POST   | `/auth/admin/refresh`       | Admin bearer token | Revoke and replace the token |
| POST   | `/auth/admin/me`            | Admin bearer token | Return the current admin profile |
| POST   | `/auth/admin/register`      | Admin bearer token | Create another admin account |

The successful auth responses are wrapped in `ApiResponse`. Login itself is handled by the Firebase authentication flow; this API does not issue a password login token.

### Signup

`POST /auth/createuser` creates the Firebase user and the local profile, then
sends a phone verification code:

```
POST /auth/createuser
Content-Type: application/json

{
  "email": "user@example.com",
  "phone": "08035292754",
  "role": "patient",
  "profession": null,
  "password": "******"
}
```

Response (`201`):

```json
{
  "success": true,
  "msg": "Success",
  "data": {
    "id": 12,
    "uid": "firebase-uid",
    "email": "user@example.com",
    "phone": "+2348035292754",
    "role": "patient",
    "firstname": null,
    "lastname": null,
    "phone_verified": false,
    "email_verified": false,
    "status": 0,
    "doc_profile": null,
    "otp_id": "otp_12345"
  }
}
```

`data` is a `UserProfile` plus `otp_id`: the id of the verification code that
was just sent to `phone`. It is returned by this endpoint only and is not stored
on the account, so the client keeps it and sends it back with the code when
confirming the phone number. Every other `UserProfile` payload omits it.

If the code cannot be sent, the request fails with `success: false` and no
account is created.

### Verifying a phone number

After signing in with Firebase and receiving an OTP, call `PUT /auth/verify_phone`
with the phone number, OTP id, and code. The endpoint verifies the OTP and marks
the authenticated account's phone number as verified:

```json
{
  "phone": "08035292754",
  "otp_id": "otp_12345",
  "code": "123456"
}
```

The response is the updated `UserProfile` in the standard `ApiResponse` envelope.
An invalid code returns HTTP `400` with the remaining attempt count when the OTP
provider supplies it. An expired code also returns HTTP `400` and asks the user
to request a new code. Once attempts are exhausted, the API returns HTTP `429`
and asks the user to request a new code. Invalid, expired, or exhausted codes
leave the profile unverified.

Provider errors are mapped by Robase's stable `error.type`, not its localized
message. Missing OTP ids return `404`; already-used codes return `409` (they are
not treated as successful verification); provider rate limits return `429`;
and upstream configuration/availability errors return `502` or `503`. The API
forwards Robase's `Retry-After` header when present.

### Sending or resending a phone verification code

`POST /auth/send-otp` sends a verification code to a phone number that is not
already verified on another account. The number may be new, belong to an
unverified account, or be the replacement phone number for an authenticated
user. This supports phone changes and social accounts that do not yet have a
phone number. The response returns the `otp_id` needed to verify that code:

```json
{
  "phone": "08035292754"
}
```

```json
{
  "success": true,
  "msg": "Success",
  "data": {
    "otp_id": "otp_67890"
  }
}
```

After authentication, use `PUT /auth/verify_phone` with this phone, the
returned `otp_id`, and the code to link and verify the number. All OTP sends,
including signup, are rate-limited using Redis. Each normalized
phone number and each client IP can request at most one OTP every 60 seconds
and three OTPs in a rolling hour. Limits are shared across API instances. A
throttled response uses HTTP `429`, includes a `Retry-After` header with the
remaining wait in seconds, and follows the standard error `ApiResponse`
envelope. A phone number already verified on an account returns `404`. The
service requires Redis configuration (`REDIS_URL`, or `REDIS_HOST` and
`REDIS_PORT`); it returns `503` rather than sending an OTP if Redis is
unavailable.

### Social sign-in

Supported providers: Google and Apple. The client completes provider sign-in
with Firebase, then posts the resulting Firebase ID token as the bearer token.
The Apple sign-in implementation remains available but its button is currently
hidden from the UI:

```
POST /auth/social_login
Authorization: Bearer <firebase-id-token>
Content-Type: application/json

{ "role": "patient", "profession": null, "firstname": null, "lastname": null }
```

Every body field is optional and only applies when the endpoint creates a new
account; existing accounts keep their stored role, profession, and names.
`firstname`/`lastname` can forward the name Apple returns once, because Apple
ID tokens omit a name claim.

The backend verifies the token, then:

1. loads the `users` row matching the Firebase `uid`, or
2. links an existing row with the same email to the new Firebase `uid` (the
   account and its order history are kept), or
3. creates a partial account with `status = 3` (`PARTIAL`), no phone number, and
   `email_verified` taken from the token.

Response data:

```json
{
  "user": {
    "id": 12,
    "uid": "firebase-uid",
    "email": "user@example.com",
    "phone": null,
    "phone_verified": false,
    "email_verified": true,
    "status": 3,
    "role": "patient",
    "firstname": "Ada",
    "lastname": "Lovelace",
    "doc_profile": null
  },
  "is_new_user": true,
  "linked_existing_account": false,
  "needs_profile": true,
  "next_step": "verify_phone",
  "sign_in_provider": "google.com"
}
```

`next_step` is `verify_phone`, `complete_profile`, or `home` and mirrors the
routing the client applies after email/password sign-in. Social accounts have no
phone number until the backend OTP flow verifies one with `PUT /auth/verify_phone`,
then `PUT /auth/add_profile` or `PUT /auth/add_profile/doc` completes the profile.
In `UserProfile` payloads, `phone` is `null` until that happens.

Client setup: Google needs `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`. Native iOS
sign-in additionally requires `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, registered
for the app's bundle ID; the iOS callback URL scheme is derived from it.
Without that iOS OAuth client, Google sign-in is unavailable on iOS, though
Google sign-in can be configured independently on Android. Add client IDs to
`.env.local` for local development and to the EAS build environment for remote
builds. Restart Expo after changing local variables and rebuild the native app
after changing iOS configuration. Apple sign-in requires the Apple provider
enabled in Firebase and an iOS provisioning profile with the Sign in with Apple
capability. It is enabled by default; set `ENABLE_APPLE_SIGN_IN=false` to
temporarily disable its button and native entitlement for teams whose current
provisioning profile does not support the capability.

## User

`GET /user/get_profile` requires authentication and currently returns a bare `UserProfile` for compatibility with the existing client. This endpoint is the remaining exception to the shared envelope contract.

## Test catalog and packages

| Method | Endpoint                                          | Auth | Response data                |
| ------ | ------------------------------------------------- | ---- | ---------------------------- |
| GET    | `/testlist`                                       | No   | `tests` and cursor paging    |
| GET    | `/testlist/categories`                            | No   | `categories`                 |
| GET    | `/testlist/all`                                   | No   | Full tests and categories    |
| GET    | `/testlist/search?search_term=...&page=1&size=10` | No   | Search results and paging    |
| GET    | `/testlist/{test_id}`                             | No   | One test                     |
| GET    | `/healthpackages`                                 | No   | `packages`                   |
| POST   | `/heathpackages/create`                           | No   | Created package              |
| GET    | `/get_recommendations`                            | Yes  | Up to five recommended tests |
| GET    | `/recommend-tests/{user_id}`                      | No   | Recommended tests            |

`/get_recommendations` returns recommended tests under `data.tests` in the shared response envelope. It excludes tests the authenticated user has already taken and tests hidden from the app catalog.

Catalog prices used for payment are the server-side `private_price` values. Client supplied test prices are not trusted.

## Orders and results

| Method | Endpoint                               | Auth | Purpose                                      |
| ------ | -------------------------------------- | ---- | -------------------------------------------- |
| GET    | `/get_orders_history?cursor=1&size=10` | Yes  | Patient's own orders                         |
| GET    | `/get_user_result?cursor=1&size=10`    | Yes  | Patient results with report files            |
| GET    | `/get_my_patients?cursor=1&size=10`    | Yes  | Orders created by the authenticated provider |
| GET    | `/checkreferral?refcode=...`           | Yes  | Validate a referral code                     |
| POST   | `/quote_order`                         | Yes  | Quote an order for wallet payment            |
| POST   | `/pay_order_with_wallet`               | Yes  | Pay a confirmed order from the wallet        |

Order list responses contain `data.items` and `data.paging`:

```json
{
  "success": true,
  "msg": "Success",
  "data": {
    "items": [],
    "paging": { "total": 0, "nextcursor": 0, "stop": true }
  }
}
```

`/get_user_result` items contain only `request_id`, `branch_accepted`, and `order_list`. Each order detail includes `report_file`, which is `null` until a result has been uploaded.

Provider-created orders keep the patient in `user_id` and the provider in `created_by_user_id`; this allows providers to retrieve orders they registered for patients.
`/get_my_patients` keeps the standard `data.items` and `data.paging` shape. Each item includes both `id` and `request_id`, `user_id` and `patient_id`, patient details in `patient`, creator details in `user`, and its `order_list`.

## Backend Paystack payments

The client no longer initializes Paystack directly. Never put the Paystack secret key in the client app.

### Initialize an order payment

`POST /initialize_order` requires authentication. The backend creates the unpaid order and test details, calculates the amount, and initializes Paystack.

```json
{
  "recipient": { "type": "self" },
  "orderInfo": {
    "service_type": "Visit to branch",
    "clinicalinfo": "",
    "address": "",
    "addressLandmark": "",
    "referrer": 0,
    "referName": ""
  },
  "testlist": [{ "id": 5189 }, { "id": 7 }],
  "channels": ["card", "bank_transfer"]
}
```

`channels` is optional. Supported values are `card`, `bank`, `ussd`, `qr`, `mobile_money`, and `bank_transfer`. If omitted, Paystack chooses the available methods.

Recipient types:

- `self`: the authenticated user is the patient.
- `existing`: provider only; send `{"type":"existing","patient_id":73}`.
- `new`: provider only; send `{"type":"new","patient":{...}}`.

For a new patient, `email` is optional. If omitted, the backend generates a temporary internal email from the phone number and creates the Firebase account with a generated password.

The backend calculates `subtotal` from active catalog `private_price` values, applies no discount, and adds `home_service_charge` only when `service_type` is `home` (case-insensitive). Client prices, totals, and discounts are ignored.

Response:

```json
{
  "success": true,
  "msg": "Success",
  "data": {
    "reference": "pyr_generated_reference",
    "authorization_url": "https://checkout.paystack.com/...",
    "access_code": "paystack_access_code",
    "amount": 7500
  }
}
```

The amount is whole naira in this API response; Paystack receives kobo. Open the returned authorization URL or use the access code with the Paystack SDK. The browser callback is not payment confirmation.

### Health package ordering

**Status: implemented in the backend and wired into the Expo checkout.**
The backend deployment must apply `alembic upgrade head` before package orders
are enabled; package purchases use separate immutable order snapshots.

#### Catalog and cart

- `/healthpackages` provides package `id`, `name`, `price`, `description`,
  `subheading`, `image`, `test_count`, and included tests under
  `test_list[].testdata`. The app displays this information and adds a package
  as one cart item at its advertised package price.
- `/initialize_order` accepts `testlist` and `packagelist`, allowing test-only,
  package-only, and mixed orders. Either list may be omitted or empty, but at
  least one selection is required. The app sends catalog package IDs separately
  and no longer blocks package payment.
- The app uses `package:<id>` as a **local cart key**, such as `package:1`, to
  avoid collisions with test IDs. This is not a backend ID and must not be sent
  in `testlist`.
- Expanding packages into standalone test IDs on the client is not a valid
  workaround: it loses package identity and charges individual `private_price`
  values instead of the package price. In the sample catalog, Wellness
  Essentials costs NGN 25,000, while its two included tests each display NGN
  2,000. Neither the displayed test prices nor their sum determines the package
  payment amount.
- Each test ID and package ID is a single selection, not a quantity-based item.
  Repeated Add to cart actions leave the cart unchanged. A compatibility guard
  rejects older saved carts with repeated quantities and asks users to re-add
  the affected selections.

#### Backward-compatible request

`POST /initialize_order` accepts an optional `packagelist`. Existing test-only
requests remain unchanged. A package-only request:

```json
{
  "recipient": { "type": "self" },
  "orderInfo": {
    "service_type": "Visit to branch",
    "clinicalinfo": "",
    "address": "",
    "addressLandmark": "",
    "referrer": 0,
    "referName": ""
  },
  "testlist": [],
  "packagelist": [{ "id": 1 }],
  "channels": ["card", "bank_transfer"]
}
```

`packagelist[].id` is the catalog package ID, not a test ID or the local cart key.
Each package/test ID may appear once; duplicates are rejected. The existing
`self`, provider `existing`, and provider `new` recipient rules still apply.

#### Implemented server behavior

1. Packages must be active, have a positive whole-naira price, contain at least
   one test, and contain only tests available in the app catalog. The server
   resolves identity, prices, and membership; client prices/totals are ignored.
2. Subtotal is standalone tests' server `private_price` values plus selected
   package prices. Included tests are not charged again. Home-service charges
   apply once per order.
3. Package identity, name, price, and membership are snapshotted at initialization.
   Included tests become ordinary reportable patient order details.
   `order_list[].package_order_id` identifies their snapshot and is `null` for
   standalone tests. Later catalog changes do not alter the initialized order.
4. A package cannot be selected with one of its included tests, and selected
   packages cannot share tests. Invalid or overlapping selections return HTTP
   422 in the shared error envelope, identifying affected IDs. The app surfaces
   the server validation error and preserves the cart for correction.
5. Package prices are allocated equally among included tests in whole naira;
   remainder naira are assigned in ascending test-ID order. Allocated
   `order_list[].amount` values sum exactly to the package price and are not
   extra charges. Partial refunds are not supported; allocated test amounts
   must not be interpreted as individual refund entitlements.
6. The existing payment response (`reference`, `authorization_url`,
   `access_code`, whole-naira `amount`) is unchanged. Checkout uses the server
   amount. Orders remain pending until the signed Paystack webhook verifies the
   payment intent; repeated delivery does not duplicate orders or test details.
7. `/get_orders_history` and `/get_my_patients` return a `packages` array on each
   order containing `package_id`, snapshotted `name`, charged `price`, and
   `test_ids`. The app displays these package purchases in order details and
   preserves test-level report viewing.

#### Acceptance checks

- Package 1 alone initializes at NGN 25,000 (before any home-service charge) and
  creates reportable details for tests 5000 and 5001 without charging them again.
- Mixed non-overlapping carts use the sum of server test and package prices.
  Test-only requests retain their current behavior.
- Provider orders keep the selected patient as the recipient and the provider
  as creator. Patients and providers can retrieve each included test's results.
- Unknown packages, invalid prices, unavailable included tests, duplicate IDs,
  empty selections, and overlapping tests return clear validation errors before
  payment is initialized.
- A package/catalog price or membership change after initialization does not
  alter the stored payable amount or included tests. Duplicate payment webhook
  delivery does not create duplicate records.
- Client-local `package:1` is sent as `packagelist: [{"id":1}]`, never as a test
  ID. No client expansion of package membership or client price is submitted.
- Quantity greater than one and partial-refund handling remain unsupported.

### Initialize a wallet top-up

`POST /initialize_wallet` requires authentication and an activated wallet:

```json
{ "amount": 5000, "channels": ["card"] }
```

It returns the same payment initialization response. The server stores the wallet intent before checkout.
The wallet UI sends the selected payment method in `channels` (a one-item array),
using `card`, `bank_transfer`, `ussd`, or `bank`.

### Paystack webhook

`POST /verify_transactions` is called by Paystack, not by the client. It requires the `X-Paystack-Signature` header calculated over the exact raw body with the Paystack secret. For `charge.success`, the server matches the reference and amount to its stored payment intent. It then confirms the order or credits the wallet. Client metadata is not used for identity, prices, or totals. Repeated delivery of a paid reference is acknowledged without a second credit.

## Virtual card wallet

| Method | Endpoint                 | Auth | Purpose                                |
| ------ | ------------------------ | ---- | -------------------------------------- |
| POST   | `/vcard/activate`        | Yes  | Create or return the user's wallet     |
| GET    | `/vcard/get_card_detail` | Yes  | Return balance and transaction history |

`data.transactions` is newest first and contains transaction ID, amount, description, type, and creation time. Internal IDs and payment references are not exposed.

### Paying for orders with wallet balance: backend requirements

**Status: full-wallet backend path implemented and wired into Expo checkout.**
Wallet top-ups are separate from wallet-funded order payments. Apply the
backend migration and complete deployment/runtime checks before the app offers
this payment option. Split wallet/Paystack checkout is **not supported**: an
order is paid either entirely from the wallet or entirely through Paystack.

#### Scope and endpoints

Wallet balance is an **additional order payment option alongside Paystack**,
not a replacement or migration away from Paystack. `/initialize_order` remains
the active endpoint for Paystack-funded orders, with its existing payment
initialization response and supported channels.

Authenticated `POST /quote_order` and `POST /pay_order_with_wallet` support
full-wallet checkout. Reuse the existing order selection and recipient
validation, but create and pay the order directly from the payer's wallet
without initializing Paystack.

`POST /quote_order` returns the server-calculated `amount` and `wallet_balance`,
the currency, and the quote expiry. A quote is payer-bound and valid for 10
minutes. Reject the purchase client-side when `wallet_balance` is below
`amount`; the server re-checks funds and will answer `INSUFFICIENT_FUNDS`.

Checkout routing:

- Card, bank transfer, or another supported Paystack method:
  `/initialize_order`, followed by Paystack checkout and webhook confirmation.
- Wallet balance: `/quote_order`, followed by explicit user confirmation and
  `/pay_order_with_wallet` with the quote and an `Idempotency-Key`.
There is no wallet + Paystack combination. A purchase is funded by exactly
one source: `/initialize_order` for Paystack, `/pay_order_with_wallet` for the
wallet. Both paths support tests, packages, and mixed carts. Wallet top-ups
continue to use `/initialize_wallet` and Paystack.

Payment of unrelated already-created unpaid orders is not supported by this
wallet endpoint. Never silently switch payment modes.

Example headers:

```http
Idempotency-Key: <unique-client-generated-key-for-this-purchase>
```

Example package-only request (test-only and mixed requests are also supported):

```json
{
  "recipient": { "type": "self" },
  "orderInfo": {
    "service_type": "Visit to branch",
    "clinicalinfo": "",
    "address": "",
    "addressLandmark": "",
    "referrer": 0,
    "referName": ""
  },
  "testlist": [],
  "packagelist": [{ "id": 1 }]
}
```

Do not accept a client wallet ID, payer ID, price, balance, discount, total, or
Paystack `channels` as payment authority. Resolve the payer and their wallet
from authentication. Preserve existing recipient rules:

- Patients pay for themselves.
- Providers may pay for themselves, an authorized existing patient, or a new
  patient using the existing `recipient` contract.
- For provider-created patient orders, debit the **provider's wallet**, not the
  patient's. Keep the patient in `user_id` and the provider as creator/payer.
- Derive payer/creator identity from authentication; do not let client referral
  fields override it. Validate any separate referral information under the
  existing referral policy.

#### Pricing, validation, and consent

- Reuse server catalog pricing: standalone tests use `private_price`; packages
  use their positive whole-naira package price. Charge included package tests
  once through the bundle, and add the home-service charge once per order.
- Preserve active/available catalog validation, package snapshots, duplicate
  and overlapping-test rejection, and included-test accounting allocation.
  Require at least one selection; quantities are not accepted.
- Reject missing/inactive wallets and insufficient funds without debiting or
  creating a paid order. Exact-balance payments are valid; a wallet balance can
  never go negative.
- Establish an explicit server-priced confirmation step before enabling direct
  wallet debit. `POST /quote_order` accepts the same selection/recipient inputs
  as `/initialize_order` except Paystack `channels`, and returns an opaque,
  payer-bound quote with `quote_id`, `subtotal`, `additional_charge`, `amount`,
  `currency: "NGN"`, `expires_at`, and the current `wallet_balance`.
  Quotes expire after 10 minutes and are single-use. The confirmed
  `/pay_order_with_wallet` request repeats the selection/recipient inputs and
  adds `quote_id`; it must not include prices, totals, wallet IDs, payer IDs, or
  Paystack channels. Bind the quote to selections, recipient, service details,
  and catalog pricing. `expires_at` is an ISO-8601 UTC timestamp. Reject
  expired, consumed, mismatched, or changed quotes
  without debit. If price or availability changes, require a new quote and user
  confirmation; never silently debit more than the confirmed amount.
- All API amounts and wallet balances are whole NGN. Persist and calculate
  them as exact whole-naira integer/decimal values (the existing database uses
  `NUMERIC(..., 0)`); do not use floating-point arithmetic for payment
  calculations.

#### Atomic debit, order creation, and idempotency

1. Use one database transaction for the wallet balance update, debit ledger
   entry, order/payment record, package snapshots, and included test details.
   Lock the wallet row or use an equivalent conditional atomic debit so two
   simultaneous purchases cannot overspend. Coordinate with concurrent top-up
   credits so neither update is lost.
2. Mark the order **paid** only when that transaction commits. Preserve the
   existing diagnostic workflow status: payment does not mean branch acceptance,
   test completion, or result readiness. Do not call or fabricate a Paystack
   webhook for wallet payments.
3. Require a 1-100 character idempotency key scoped to the authenticated payer
   and operation.
   Enforce database uniqueness and bind the key to the canonical purchase
   inputs/quote. Same key and same inputs replay the original success without
   another debit; same key with different inputs returns HTTP 409. Concurrent
   requests with the same key must produce one order and one debit.
4. Retain idempotency keys and successful response snapshots indefinitely unless
   a future migration publishes a bounded retention policy. After a network
   timeout, a retry with the same key must resolve the committed
   outcome even if the original response was lost. Check a completed replay
   before rejecting an expired quote.
5. On validation failure or transaction failure, roll back all database changes;
   do not leave a debit without an order, a paid order without a debit, or
   partially created package/test records. Send notifications only after commit.
6. New-patient Firebase creation is external to the debit transaction. Provision
   the Firebase identity and patient row before attempting wallet debit;
   reconcile an existing Firebase email only when its phone matches, then reuse
   its UID. Persist the patient row so a retry finds it by phone rather than
   creating a duplicate. Provisioning errors occur before debit/order creation.
   A failed or insufficient payment may leave that provisioned patient account
   in place for a safe retry.

#### Success response and read endpoints

Return the shared envelope only after durable payment completion. Proposed
response fields:

```json
{
  "success": true,
  "msg": "Order paid with wallet",
  "data": {
    "request_id": 42,
    "order_reference": "ORD-2026-0042",
    "payment_method": "wallet",
    "payment_status": "paid",
    "currency": "NGN",
    "subtotal": 25000,
    "additional_charge": 0,
    "amount": 25000,
    "wallet_balance": 5000
  }
}
```

- Do not return a Paystack access code or authorization URL for wallet payments.
  `wallet_balance` is the balance after the purchase; an idempotency replay
  repeats the original response, so the app should refresh for the latest balance.
- `/get_orders_history` and `/get_my_patients` must include paid wallet orders,
  retain package snapshots and test-level reports, and expose documented
  additive `payment_method` and `payment_status` fields. Paystack order
  initialization reports `payment_method: "paystack"` and
  `payment_status: "pending"` until its signed webhook succeeds; wallet orders
  report `"wallet"` / `"paid"` immediately after the debit transaction commits.
  Preserve current ownership checks and the diagnostic `status` field.
- `/vcard/get_card_detail` returns `wallet_balance`, the committed balance.
  It must reflect the committed balance and one debit transaction with a stable
  transaction ID,
  signed negative amount (or a documented equivalent), order description, debit type, and creation date.
  The debit uses `trans_type: "order_debit"` and has a negative `amount`.
  Internal payment secrets and other users' wallet data must not be exposed.
- Maintain an auditable relationship between the wallet ledger, payer, order,
  and idempotency record. A client cannot manufacture wallet credits or mark
  orders paid.

#### Errors and remaining policies

Use appropriate HTTP status codes with `success: false`, an actionable `msg`,
and `data.detail`. Publish stable machine-readable codes (proposed `data.code`):

| HTTP | Proposed code | Meaning |
| --- | --- | --- |
| 401 | `AUTH_REQUIRED` | Missing/expired authentication |
| 403 | `RECIPIENT_FORBIDDEN` | Recipient is not permitted for this payer |
| 404 | `WALLET_NOT_FOUND` | Payer has not activated a wallet |
| 409 | `WALLET_INACTIVE` | Wallet is inactive/blocked |
| 409 | `INSUFFICIENT_FUNDS` | Current balance cannot cover the confirmed total |
| 409 | `IDEMPOTENCY_CONFLICT` | Key reused with different purchase inputs |
| 409 | `QUOTE_EXPIRED_OR_CHANGED` | Quote needs renewal/user confirmation |
| 422 | `INVALID_ORDER_SELECTION` | Empty, unavailable, duplicate, or overlapping selections |
| 503 | `PAYMENT_TEMPORARILY_UNAVAILABLE` | Purchase did not complete; retry safely with the same key |

Apply deployment-level rate limits to quote, purchase, and patient-provisioning
requests before enabling wallet checkout publicly.

For insufficient funds, `data.wallet_balance` and `data.required_amount` return
the payer-only current balance and required total so the app can offer a
top-up. All errors use the shared response envelope; wallet endpoint errors
include their stable `data.code`. Do not return success for a pending or failed
debit. Limit abuse of purchase/provisioning endpoints and record operational
failures without logging tokens or sensitive patient data.

Cancellation does not automatically credit the wallet. Refunds need a separately
approved, authorized, idempotent reversal policy linked to the original debit,
with limits preventing refunds beyond the amount paid. Partial package refunds
remain unsupported. Preserve original ledger entries; use reversal entries
instead of deleting financial history.

#### Acceptance tests and frontend handoff

- Test-only, package-only, and mixed non-overlapping purchases charge server
  prices exactly once, preserve recipient/creator identity, and create all
  reportable test details. Test both branch and home collection.
- Exact-balance payment succeeds with zero remaining balance. Insufficient,
  missing, or inactive wallets cause no debit or paid order.
- Two concurrent purchases whose combined amounts exceed the balance cannot
  both succeed. Concurrent top-up and purchase preserve both ledger updates.
- Duplicate and concurrent same-key requests create one debit/order; changed
  payloads conflict. A timeout after commit is recovered by replaying the key.
- Quote expiry, changed prices, tampered totals/IDs, forbidden recipients,
  unavailable tests/packages, and overlaps are rejected without payment.
- Inject failures during order, snapshot, test-detail, ledger, and patient
  provisioning steps; verify rollback/compensation and retry behavior.
- Verify balance/transaction reads, patient/provider history, and results after
  purchase. Existing Paystack orders and top-ups must remain unchanged.
- Publish the final endpoint/quote schemas, error codes, idempotency policy, and
  database migration/deployment steps. Apply migration
  `9a7c6d5e4f32_add_wallet_order_payments` with `alembic upgrade head` before
  deploying the backend. The frontend can then
  add Wallet balance to order payment methods, confirm the server quote, send
  one stable key per purchase/retry, and refresh wallet/order data after
  success. Never deduct locally or retry a timed-out purchase with a fresh key
  automatically.

#### Split wallet + Paystack payments

**Status: not supported.** Order payment methods are exactly two: Paystack
checkout for the full total, or the wallet balance for the full total. There
is no combined wallet + Paystack checkout, no wallet hold/reservation state,
and no partial wallet debit. Callers must never split an order total across
payment sources.

## Chat

| Method | Endpoint           | Auth                | Purpose                                         |
| ------ | ------------------ | ------------------- | ----------------------------------------------- |
| POST   | `/chatbot/query`   | No in current route | AI recommendation restricted to catalog matches |
| GET    | `/chatbot/history` | Yes                 | Read chat history                               |
| DELETE | `/chatbot/history` | Yes                 | Clear chat history                              |

Chat query data contains `recommendation` and `recommended_tests`. Only matched catalog tests should be treated as available tests.

## Remote/admin endpoints

These are operational endpoints and should be protected at the deployment layer as appropriate:

- `GET /remote/get_order/{order_ref}`
- `POST /remote/accept_order`
- `POST /remote/postresult`
- `GET /admin/get_all_orders`
- `GET /admin/get_order_by_id?id={request_id}`
- `GET /admin/get_order_by_date?startdate=YYYY-MM-DD&enddate=YYYY-MM-DD`

These three order routes return the standard `ApiResponse` envelope. The by-id route puts one order in `data`. The two list routes accept `page` (default 1) and `size` (default 20, maximum 100) and put an `OrderPageData` object in `data`: `items` is the page of orders, newest first, and `paging` contains `total`, `nextcursor`, and `stop`. `nextcursor` is the next page number, or `0` on the last page. `created_at`, `date_reported`, and `date_uploaded` are ISO datetimes, and unset optional fields are omitted. `startdate` and `enddate` are inclusive calendar days, so an order created during the end date is included. A reversed range returns HTTP 422. An unknown order id returns HTTP 400.

`POST /remote/postresult` stores the report URL in `order_details.report_file`; that URL appears in `/get_user_result` after upload.

## Migrated Laravel admin and branch API

The Laravel admin and branch operations are now exposed through typed FastAPI
routes. All responses use the standard `ApiResponse` envelope, including
errors. Admin routes require an admin bearer token from `/auth/admin/login`;
branch routes require `X-API-Key`, configured on the server as `REMOTE_API_KEY`.
The former Laravel paths are not aliases on these routes, so update callers to
the paths below before switching them to FastAPI.

Admin login accepts either JSON or URL-encoded credentials:

```json
{ "username": "admin", "password": "..." }
```

Its response data contains `access_token` and `token_type`. Logout revokes the
current token; refresh revokes it and returns a replacement with a fresh token
identifier. Token data also contains `expires_in` in seconds. Disabled admins
cannot sign in or use existing tokens. Admin registration requires an existing
active admin token; new passwords must be at least 12 characters. Legacy
Laravel JWTs are not accepted; administrators must sign in to FastAPI again.
Provision the first active admin out of band or import the existing admin
account records before relying on authenticated admin routes.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/admin/test-categories` | List categories and referral/platinum rates |
| GET | `/admin/test-types` | List test types with all prices and branch sync flags |
| POST | `/admin/test-types` | Create a test type; returns HTTP 201 |
| PUT | `/admin/test-types/{test_id}` | Update a test type and reset branch sync flags |
| DELETE | `/admin/test-types/{test_id}` | Delete a test type; returns HTTP 409 if orders reference it |
| GET | `/admin/bank-accounts` | List referral bank accounts |
| GET | `/admin/bank-accounts/banks` | Nigerian bank list from Paystack |
| POST | `/admin/bank-accounts/resolve` | Resolve an account name using Paystack |
| POST | `/admin/bank-accounts` | Add a bank account; returns HTTP 201 and rejects duplicates with 409 |
| PUT | `/admin/bank-accounts/{account_id}` | Replace a bank account and its referral contact association |
| GET | `/admin/referrals/commissions` | Query commission totals by date range and optional branch |
| GET | `/admin/sync-status` | List branch sync timestamps |

Admin collection endpoints for test categories, test types, bank accounts,and
referral commissions accept
`page` (default `1`) and `size` (default `10`, maximum `100`). Their existing
collection field remains in `data`, with pagination metadata alongside it:
`paging.total`, `paging.nextcursor` (the next page, or `0` when finished), and
`paging.stop`. `/remote/test-types/unsynced/{branch}` uses the same `page`/`size`
parameters and `paging` metadata.

Test-type create/update bodies use `testname`, `testcategory_id`,
`private_price`, `hmo_price`, and `corporate_price`. `hmo_price` defaults to
zero. The update resets `st_update`, `wj_update`, and `rd_update` to zero so
each branch receives the change.

Bank-account creation accepts `account_name`, `account_number`, `bank_name`,
`phone`, and optional `email` and `institution`. Phone numbers are normalized
to E.164. `PUT /admin/bank-accounts/{account_id}` accepts the same complete
body to replace the account details. It returns HTTP 404 when the account does
not exist and HTTP 409 when the normalized phone already has another account.
Changing the phone links the account to that phone's referral contact (creating
one when needed) and clears the previous contact's `has_bank` flag when it no
longer has a linked bank account. The commission report requires ISO `datefrm` and `dateto` query
parameters; `branch` may be `all`, `StationRoad`, `Woji`, or `Rumuodara`.
Response data is `{ "referrals": [...] }`; each referral retains the legacy
field names, including `hostpitalName` and `commision`.

The Paystack bank-list endpoint returns Nigerian NGN banks and accepts `page`
and `size` (maximum `100`). Its data contains `banks` with the Paystack bank
`name` and `code` plus available bank metadata, and the same `paging` fields
shape described above; `paging.total` is nullable when Paystack does not return
a total count. Account resolution accepts:

```json
{ "account_number": "0123456789", "bank_code": "044" }
```

The account number must contain exactly 10 digits. A successful response has
`data.account_number`, `data.account_name`, and `data.bank_id`; this only
resolves the account and does not create or update a stored bank account.
Invalid account details return HTTP 422; Paystack service failures return
HTTP 502. Both Paystack endpoints require an admin bearer token and use the
server-side `PAYSTACK_SK`; never send the secret key to clients.

Branch routes use the machine-to-machine API key, not an admin JWT:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/remote/referrals` | Idempotently ingest one branch commission record |
| PATCH | `/remote/referrals/sync` | Update a branch's sync timestamp |
| GET | `/remote/referrals/client-status?refphone=...` | Return the legacy referral-client status code |
| DELETE | `/remote/referrals/{trans_id}?branch=...` | Idempotently delete the commission for the specified transaction and branch |
| GET | `/remote/test-types/unsynced/{branch}?page=1&size=10` | List catalog entries not yet synced to a branch |
| PATCH | `/remote/test-types/{test_id}/sync?branch=...` | Acknowledge one catalog entry's branch sync |

`POST /remote/referrals` accepts the legacy field names `refPhone`, `transID`,
`refID`, `refName`, `patientname`, `date_reg`, `amtToPay`, `commission`,
`hostpitalName`, `branch`, `scan`, `xray`, `lab`, `echo`, `mri`, and
`special_assay`. `date_reg` accepts `DD/MM/YYYY hh:mm AM/PM` or `YYYY-MM-DD`.
Its response data contains `result` (`1` added, `0` already present, `2`
referral client not registered) and `detail`.

The referral ingestion key is `(transID, branch)`: duplicate requests do not
create or update a record. Missing referral dates are corrected only through the manually run, one-record
utility `scripts/repair_referral_date.py`. From the repository root, preview a
correction with:

```sh
venv/bin/python -m scripts.repair_referral_date --referral-id <id> --date YYYY-MM-DD
```

The script defaults to dry-run and only writes with
`--apply --confirm I_HAVE_VERIFIED_REFERRAL_AND_DATE`. It refuses to overwrite
a date that is already set. Review the target referral and source date before
applying; the utility is an operational script, not an HTTP endpoint.

The legacy `populatedata` and `mergecardbank` bulk GET operations are not
exposed as HTTP endpoints. Use the reviewed dry-run-first import procedure
instead. The legacy `getbug`/`fixbug` operations are not exposed as permanent
HTTP endpoints; use the reviewed one-record date repair utility only when
needed. Configure Redis for OTP sending and `REMOTE_API_KEY` before enabling
branch operations in a deployment.

The root and `/health` JSON endpoints also use `ApiResponse`; their data
payloads retain the existing `Hi` and `HealthCheck` fields, respectively.
