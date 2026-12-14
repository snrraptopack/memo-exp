export const lessons = [
  {
    name: 'Counter',
    icon: 'counter',
    hint: 'Change count * 2 to count * 3 and run again. Which two results change?',
    source: `export function App() {
  let count = 2;
  const doubled = count * 2;
  const squared = count ** 2;
  const total = doubled + squared;

  return (
    <section>
      <output id="count">{count}</output>
      <output id="doubled">{doubled}</output>
      <output id="squared">{squared}</output>
      <output id="total">{total}</output>

      <button onClick={() => count++}>
        Increment +
      </button>
    </section>
  );
}`,
  },
  {
    name: 'Cart',
    icon: 'cart',
    hint: 'Add a book. The price stays fixed because the click only changes the quantity.',
    source: `export function App() {
  const price = 12;
  let quantity = 2;
  const subtotal = price * quantity;
  const discount = subtotal >= 36 ? 5 : 0;
  const total = subtotal - discount;

  return (
    <section>
      <output id="price">{price}</output>
      <output id="quantity">{quantity}</output>
      <output id="subtotal">{subtotal}</output>
      <output id="discount">{discount}</output>
      <output id="total">{total}</output>
      <button onClick={() => quantity++}>
        Add a book +
      </button>
    </section>
  );
}`,
  },
  {
    name: 'Threshold',
    icon: 'signal',
    hint: 'Click several times. The label depends on the score, but its text only changes at the threshold.',
    source: `export function App() {
  let score = 8;
  const goal = 10;
  const reached = score >= goal;
  const label = reached ? "Done" : "Keep going";

  return (
    <section>
      <output id="score">{score}</output>
      <output id="goal">{goal}</output>
      <output id="reached">{String(reached)}</output>
      <output id="label">{label}</output>
      <button onClick={() => score++}>
        Add a point +
      </button>
    </section>
  );
}`,
  },
];
