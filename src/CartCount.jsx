import { useLayoutEffect, useRef } from 'react';

export default function CartCount({ count, reducedMotion }) {
  const previousCount = useRef(count);
  const currentDigit = useRef(null);
  const oldDigit = useRef(null);
  const heat = useRef(null);

  useLayoutEffect(() => {
    const previous = previousCount.current;
    previousCount.current = count;
    if (!count || count === previous || reducedMotion || !currentDigit.current.animate) return;

    oldDigit.current.textContent = previous;
    const animations = [
      oldDigit.current.animate([
        { transform: 'translateY(0)', opacity: 1 },
        { transform: 'translateY(-4px)', opacity: 0 },
      ], { duration: 242, easing: 'ease-in-out' }),
      currentDigit.current.animate([
        { transform: 'translateY(4px)', opacity: 0 },
        { transform: 'translateY(0)', opacity: 1 },
      ], { duration: 254, easing: 'ease-in-out' }),
      heat.current.animate([
        { opacity: 0 },
        { opacity: .65, offset: .34 },
        { opacity: .42, offset: .64 },
        { opacity: 0 },
      ], { duration: 430, easing: 'ease-in-out' }),
    ];
    return () => animations.forEach((animation) => animation.cancel());
  }, [count, reducedMotion]);

  return (
    <span className="cart-count" aria-hidden="true" hidden={!count}>
      <span ref={heat} className="cart-count-heat" />
      <span className="cart-count-face">
        <span ref={currentDigit}>{count}</span>
        <span ref={oldDigit} className="cart-count-old" />
      </span>
    </span>
  );
}
