# Task 4: Online Payments with Webhooks and Refunds

Khelbaadi Turfs and its payment service are fictional; this project uses a local sandbox and does not move real money.

```mermaid
sequenceDiagram
    participant Customer
    participant App as Your App
    participant Service as Payment Service (local sandbox)
    Customer->>App: Book slot, then click Pay
    App->>App: Insert payment with status started and unique payment_number
    App-->>Customer: Open local pretend payment page
    Customer->>Service: Click Pay now or Cancel
    alt Pay now
        Service->>App: POST signed payload to /webhook
        App->>App: Verify HMAC-SHA256; only this webhook can set status paid
        App-->>Service: Acknowledge once; duplicate webhook is a no-op
    else Cancel
        Service->>App: POST cancellation request
        App->>App: Set status cancelled; leave it unpaid
    end
    Customer->>App: Office requests a refund
    App->>App: Record sandbox refund within remaining paid balance
```

The customer books a slot first, then the **Pay** button creates a `started` payment and opens the local sandbox page. **Pay now** makes the pretend payment service POST its HMAC-SHA256 signed message to `/webhook`; the app checks the signature before reading or changing payment data. **Cancel** leaves the payment unpaid and marks it `cancelled`. The unique `payment_number` makes repeated webhook deliveries idempotent, and SQLite tracks refunds so their total cannot exceed the paid amount. No card numbers, UPI IDs, or passwords are requested or stored.

## Run the app

Use Node.js 22.13 or newer; no packages need installation.

```powershell
$env:PAYMENT_WEBHOOK_SECRET = 'local-demo-secret-change-me'
npm start
```

Open `http://localhost:3000`, make a booking, and choose **Pay** to open the pretend payment page. **Pay now** triggers the signed webhook; **Cancel** leaves it unpaid. The office refund page is `http://localhost:3000/office.html`.

## Run the tests

```powershell
npm test
```

The five Task 4 payment tests cover successful payment, cancellation, a bad signature, duplicate webhook delivery, and an overlarge refund. The full test suite also runs the existing booking tests.

```text
✔ Paid: a valid signed webhook marks the payment paid
✔ Cancelled: cancel leaves the payment not paid
✔ Wrong signature: returns 401 without changing payment data
✔ Message twice: duplicate webhook changes nothing on the second call
✔ Refund too large: rejected without recording a refund
```
