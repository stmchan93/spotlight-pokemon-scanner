import type { StyleProp, ViewStyle } from 'react-native';

import { DeltaPill } from '@spotlight/design-system';

import { formatTrendBadge } from '@/features/market/trending-model';

type TrendChangeBadgeProps = {
  changePercent: number | null | undefined;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/** The trending "▲ 18%" / "▼ 12%" chip (whole percent, delta ramp); hidden without data. */
export function TrendChangeBadge({ changePercent, style, testID }: TrendChangeBadgeProps) {
  const badge = formatTrendBadge(changePercent);
  if (!badge) {
    return null;
  }
  return <DeltaPill changePercent={badge.tone} label={badge.label} style={style} testID={testID} />;
}
