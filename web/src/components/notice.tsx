'use client';

import { AnimatePresence, motion } from 'motion/react';

export interface Message {
  text: string;
  isProblem?: boolean;
  isQuiet?: boolean;
}

export function Notice({ message }: { message: Message | null }) {
  return (
    <div aria-live="polite">
      <AnimatePresence mode="popLayout" initial={false}>
        {message && (
          <motion.p
            key={message.text}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className={`border-l-4 bg-pit px-4 py-3 text-haze ${message.isQuiet ? 'lg:sr-only' : ''} ${message.isProblem ? 'border-tally' : 'border-phone'}`}
          >
            {message.text}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
