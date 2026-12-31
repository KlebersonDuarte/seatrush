'use client';

import { AnimatePresence, motion } from 'motion/react';
import type { CSSProperties } from 'react';
import type { Artwork, EventDetails } from '@/lib/types';
import { DoorArt } from './door-art';
import { PersonArt } from './person-art';
import { PosterArt } from './poster-art';

const FARTHEST = 24;
const MOST_BEHIND = 12;
const WALL_STEP = 5;

const range = (from: number, to: number) =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);

const at = (steps: number): CSSProperties => ({ translate: `calc(${steps} * var(--gap)) 0` });

// Everything is placed by the number of steps from the buyer, who stays still while the street moves.
export function Pavement({
  ahead,
  behind,
  event,
  isDoorOpen,
}: {
  ahead: number;
  behind: number;
  event: EventDetails;
  isDoorOpen: boolean;
}) {
  const door = ahead + 1;
  const people = [
    ...range(-Math.min(behind, MOST_BEHIND), -1),
    ...range(1, Math.min(ahead, FARTHEST)),
  ].reverse();
  const wall = range(
    Math.max(1, Math.ceil((door - FARTHEST) / WALL_STEP)),
    Math.floor((door + MOST_BEHIND + 3) / WALL_STEP),
  );
  const posts = range(
    Math.max(0, Math.ceil((door - FARTHEST) / 2)),
    Math.floor((door + MOST_BEHIND + 2) / 2),
  );
  return (
    <div className="street" aria-hidden="true">
      <div className="street-frame">
        <div className="street-scene">
          <div className="street-floor" />
          <div className="street-place" style={{ '--door': door } as CSSProperties}>
            {wall.map((index) => (
              <div key={index} className="street-item bottom-(--floor)" style={at(door - index * WALL_STEP)}>
                {index % 2 === 0 ? <Lamp /> : <Case artwork={event.artwork} />}
              </div>
            ))}
            {door <= FARTHEST && (
              <div className="street-item bottom-(--floor)" style={at(door + 1.15)}>
                <DoorArt show={event.name} isOpen={isDoorOpen} />
              </div>
            )}
            <div className="spotlight" />
            <div className="spotlight-pool" />
            <AnimatePresence initial={false}>
              {people.map((steps) => (
                <div key={steps} className="street-item bottom-(--feet)" style={at(steps)}>
                  <motion.div
                    className="person"
                    initial={{ opacity: 0, x: -30 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: steps > 0 ? 60 : -30 }}
                    transition={{ duration: 0.5 }}
                    style={walk(ahead, steps)}
                  >
                    <PersonArt seed={steps + 40} />
                  </motion.div>
                </div>
              ))}
            </AnimatePresence>
            <div className="street-item bottom-(--feet)">
              <div className="person" style={walk(ahead, 0)}>
                <PersonArt seed={0} isYou />
              </div>
            </div>
            {posts.map((index) => (
              <div key={index} className="street-item bottom-0" style={at(door - index * 2 + 0.5)}>
                <Post hasRope={index < posts.length + (posts[0] ?? 0) - 1} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const walk = (ahead: number, steps: number): CSSProperties => ({
  animationName: ahead % 2 === 0 ? 'step-even' : 'step-odd',
  animationDelay: `${Math.max(0, 8 - Math.abs(steps)) * 25}ms`,
});

function Post({ hasRope }: { hasRope: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 40 100"
      className="absolute bottom-[6%] left-0 h-[calc(var(--tall)*0.42)] -translate-x-1/2 overflow-visible"
    >
      {hasRope && (
        <path
          className="rope"
          d="M20 22Q-90 78 -199 22"
          fill="none"
          stroke="#a3283c"
          strokeWidth="8"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
      <ellipse cx="20" cy="95" rx="17" ry="5" fill="#8a6326" />
      <path d="M17 18H23V94H17Z" fill="#e0a84a" />
      <path d="M21 18H23V94H21Z" fill="#fff0bf" />
      <circle cx="20" cy="14" r="8" fill="#e9b858" />
      <circle cx="22" cy="11" r="3" fill="#fff6d8" />
    </svg>
  );
}

function Lamp() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 200 320"
      className="absolute bottom-0 left-0 h-[calc(var(--tall)*1.75)] -translate-x-1/2"
    >
      <defs>
        <radialGradient id="lamp-light">
          <stop offset="0" stopColor="#ffd98a" stopOpacity=".6" />
          <stop offset="1" stopColor="#ffd98a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d="M76 0H124V320H76Z" fill="#fff" opacity=".045" />
      <path d="M70 0H130V12H70ZM68 296H132V320H68Z" fill="#fff" opacity=".07" />
      <circle cx="100" cy="92" r="98" fill="url(#lamp-light)" />
      <path d="M98 110H102V140H98Z" fill="#1a1426" />
      <path d="M86 70H114L108 112H92Z" fill="#fff0c4" />
      <path d="M82 70L100 56L118 70ZM90 112H110V118H90Z" fill="#1a1426" />
    </svg>
  );
}

function Case({ artwork }: { artwork: Artwork }) {
  return (
    <div className="case absolute bottom-[calc(var(--tall)*0.42)] left-0 w-[calc(var(--gap)*2.5)] -translate-x-1/2 p-1.5">
      <PosterArt artwork={artwork} className="aspect-[4/5] w-full rounded-sm" />
    </div>
  );
}
