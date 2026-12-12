import { useId } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { gradients } from '../tokens';

const RING_STROKE = 1;

/**
 * The 1pt Ekalight AI gradient border (yellow → purple, `gradients.ekalightAi`)
 * around a pill of the given measured size. Absolutely fills its parent; the
 * parent owns the radius and measures itself (an SVG stroke needs real pixels).
 */
export function GradientRing({ height, testID, width }: { height: number; testID?: string; width: number }) {
  // One gradient id per ring: two rings on screen must not share a <Defs> id.
  const id = `gradientRing${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <Svg height={height} pointerEvents="none" style={StyleSheet.absoluteFill} testID={testID} width={width}>
      <Defs>
        <LinearGradient id={id} x1="0" x2="1" y1="0" y2="0.18">
          {gradients.ekalightAi.map((stop) => (
            <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect
        fill="none"
        height={height - RING_STROKE}
        rx={(height - RING_STROKE) / 2}
        stroke={`url(#${id})`}
        strokeWidth={RING_STROKE}
        width={width - RING_STROKE}
        x={RING_STROKE / 2}
        y={RING_STROKE / 2}
      />
    </Svg>
  );
}
