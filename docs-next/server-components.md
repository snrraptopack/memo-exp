# Server-rendered components

A server function can return markup with `page(...)`. The component runs on the
server, and its HTML is shown wherever you place the result. Server functions that
use `page` can be written in `.auwla` or `.tsx`:

Use this when the server should build a section such as a receipt or an article
body. [`app.ssr`](./server-rendering.md) renders the enclosing document. A
[`get` that returns data](./server-functions.md#read-and-write-data) lets the
calling component choose its own markup.

## Return markup from a function

```tsx
// server/components/Receipt.auwla
type ReceiptProps = {
  orderId: string;
  total: number;
};

export function Receipt({ orderId, total }: ReceiptProps) {
  return (
    <section class="receipt">
      <h2>"Order {orderId}"</h2>
      <p>"Total: GH₵ {total.toFixed(2)}"</p>
    </section>
  );
}
```

```tsx
// server/functions/orders.auwla
import { page } from '@auwla/server';
import { define } from '../define';
import { Receipt } from '../components/Receipt.auwla';

export const getReceipt = define.function({
  async get({ services }, orderId: string) {
    const order = await services.database.order(orderId);

    return page(<Receipt orderId={orderId} total={order.total} />);
  },
});
```

```tsx
import { getReceipt } from '#server-functions';

export function OrderView() {
  const receipt = getReceipt('A17');

  return <div>receipt</div>;
}
```

## What reaches the browser

A component with no interactivity is sent as HTML only, with none of its code.
Libraries it calls while rendering, like a Markdown renderer or a syntax
highlighter, stay on the server with it.

A component with event handlers or state goes to the browser too, with everything
it imports. It can't take other code of the `server` folder with it: if it imports
your database module, the build stops and names the import. Use such code in the
server function, and pass the page the result, as in
`page(<Post html={markdown(post.body)} />)`. A package it imports goes to the
browser with it, and the build warns you, in case you meant it to stay on the
server.

Only the fields the page reads cross the network. Pass it a whole `user`, and if
it reads only `user.name`, the user's other fields stay on the server.

Add `live` to the function, and the page re-renders on the server when its data
changes. What the user typed or opened in it stays as it was.

See [Live data](./server-live.md) for matching an update to the reads that
should run again.
