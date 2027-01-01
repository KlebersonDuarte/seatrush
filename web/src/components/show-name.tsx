import type { CSSProperties, ReactNode } from 'react';

const LONGEST_WHOLE_WORD = 16;

interface Props {
  as: 'h1' | 'h2' | 'h3' | 'p';
  name: string;
  className?: string;
  children?: ReactNode;
}

// The longest word of the name sets the size, so that no word breaks in a narrow place.
export function ShowName({ as: Tag, name, className = '', children = name }: Props) {
  const longest = Math.max(...name.split(/\s+/).map((word) => word.length));
  return (
    <div className="@container">
      <Tag
        className={`show-name sign ${className}`}
        style={{ '--longest-word': Math.min(longest, LONGEST_WHOLE_WORD) } as CSSProperties}
      >
        {children}
      </Tag>
    </div>
  );
}
