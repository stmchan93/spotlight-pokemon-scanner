import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { cardGrid } from '@spotlight/design-system';

type CardTileGridProps<T> = {
  items: readonly T[];
  keyExtractor: (item: T) => string;
  renderTile: (item: T, index: number) => ReactNode;
  testID?: string;
};

/**
 * Two-up white tiles flush to the screen edges on the gray-50 card grid
 * (Home → Overview, Search's CARDS). Plain Views, for short lists inside a
 * ScrollView; long lists use `CardTileGridCell` in a `FlatList numColumns={2}`.
 */
export function CardTileGrid<T>({ items, keyExtractor, renderTile, testID }: CardTileGridProps<T>) {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += 2) {
    rows.push(items.slice(index, index + 2));
  }
  return (
    <View style={cardTileGridStyles.grid} testID={testID}>
      {rows.map((row, rowIndex) => (
        <View
          key={keyExtractor(row[0])}
          style={[cardTileGridStyles.row, rowIndex === rows.length - 1 ? cardTileGridStyles.lastRow : null]}
        >
          {row.map((item, column) => (
            <CardTileGridCell column={column} key={keyExtractor(item)}>
              {renderTile(item, rowIndex * 2 + column)}
            </CardTileGridCell>
          ))}
          {row.length < 2 ? <View style={cardTileGridStyles.spacer} /> : null}
        </View>
      ))}
    </View>
  );
}

/** One tile slot; `column` 0 rounds its inner (right) corners, 1 its left ones. */
export function CardTileGridCell({ column, children }: { column: number; children: ReactNode }) {
  return (
    <View style={[cardTileGridStyles.cell, column % 2 === 0 ? cardTileGridStyles.leading : cardTileGridStyles.trailing]}>
      {children}
    </View>
  );
}

export const cardTileGridStyles = StyleSheet.create({
  grid: {
    backgroundColor: cardGrid.background,
  },
  cell: {
    backgroundColor: cardGrid.tileFill,
    flex: 1,
    overflow: 'hidden',
  },
  lastRow: {
    paddingBottom: cardGrid.gap,
  },
  // Tiles run flush to the screen edges, so only the corners facing the centre gap round.
  leading: {
    borderBottomRightRadius: cardGrid.tileRadius,
    borderCurve: 'continuous',
    borderTopRightRadius: cardGrid.tileRadius,
  },
  row: {
    flexDirection: 'row',
    gap: cardGrid.gap,
    paddingTop: cardGrid.gap,
  },
  spacer: {
    flex: 1,
  },
  trailing: {
    borderBottomLeftRadius: cardGrid.tileRadius,
    borderCurve: 'continuous',
    borderTopLeftRadius: cardGrid.tileRadius,
  },
});
