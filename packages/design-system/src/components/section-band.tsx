import { View, type StyleProp, type ViewStyle } from 'react-native';

import { useSpotlightTheme } from '../theme';
import { borderWidths } from '../tokens';

type SectionBandProps = {
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/** Full-bleed 4pt gray-50 band between page sections (Figma 7073:25126). */
export function SectionBand({ style, testID }: SectionBandProps) {
  const theme = useSpotlightTheme();
  return (
    <View
      accessible={false}
      style={[{ alignSelf: 'stretch', backgroundColor: theme.colors.gray50, height: borderWidths.sectionBand }, style]}
      testID={testID}
    />
  );
}
