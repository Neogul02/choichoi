'use client';

import { useEffect, useRef } from 'react';
import { motion, useMotionValue, useTransform, useReducedMotion, animate } from 'framer-motion';

/**
 * 숫자가 카운트되며 바뀐다 — 처음엔 0에서 천천히, 이후 값이 바뀌면 스프링으로.
 * POS 매출 배너와 내 근무 급여가 같이 쓴다. 동작 줄이기 설정이면 바로 값을 보여준다.
 */
export default function AnimatedNumber({ value, formatter }: { value: number; formatter: (n: number) => string }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(reduce ? value : 0);
  const display = useTransform(mv, (v) => formatter(Math.round(v)));
  const isFirst = useRef(true);

  useEffect(() => {
    if (reduce) {
      mv.set(value);
      return undefined;
    }
    if (isFirst.current) {
      isFirst.current = false;
      const c = animate(mv, value, { duration: 1.8, ease: [0.16, 1, 0.3, 1] });
      return () => c.stop();
    }
    const c = animate(mv, value, { type: 'spring', stiffness: 130, damping: 22 });
    return () => c.stop();
  }, [value, mv, reduce]);

  return <motion.span>{display}</motion.span>;
}
