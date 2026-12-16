import type { ReactElement } from "react";
import { View } from "react-native";

import type { FlashListProps } from "@shopify/flash-list";

function renderPart(part: unknown): ReactElement | null {
  if (typeof part === "function") {
    const Component = part as React.ComponentType<object>;
    return <Component />;
  }
  if (part && typeof part === "object" && "type" in part) return part as ReactElement;
  return null;
}

export function FlashList<TItem>({
  data,
  renderItem,
  keyExtractor,
  ListEmptyComponent,
  ListHeaderComponent,
  ListFooterComponent,
}: FlashListProps<TItem>): ReactElement {
  const items = data ?? [];
  return (
    <View>
      {renderPart(ListHeaderComponent)}
      {items.length === 0
        ? renderPart(ListEmptyComponent)
        : items.map((item, index) => (
            <View key={keyExtractor ? keyExtractor(item, index) : index}>
              {renderItem ? renderItem({ item, index, target: "Cell" }) : null}
            </View>
          ))}
      {renderPart(ListFooterComponent)}
    </View>
  );
}
