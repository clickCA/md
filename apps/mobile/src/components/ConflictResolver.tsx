import { Pressable, ScrollView, Text, View } from "react-native";

import { CheckIcon } from "@solar-icons/react-native/linear/check";
import { DangerTriangleIcon } from "@solar-icons/react-native/linear/danger-triangle";
import type { DocumentSegment } from "@md/core";

import { useTheme } from "../theme/ThemeProvider";

export type ConflictChoice = "local" | "remote" | "both";

const CHOICES: { choice: ConflictChoice; label: string }[] = [
  { choice: "local", label: "Keep local" },
  { choice: "remote", label: "Keep remote" },
  { choice: "both", label: "Both" },
];

/** Per-hunk 3-way resolver: local/remote preview cards and one row of choices. */
export function ConflictResolver({
  segments,
  onResolve,
}: {
  segments: DocumentSegment[];
  onResolve(hunkId: string, choice: ConflictChoice): void;
}) {
  const { theme } = useTheme();

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerStyle={{ padding: 16, gap: 12 }}
      keyboardShouldPersistTaps="handled"
    >
      <View className="flex-row items-center gap-2.5 rounded-xl border border-modified-line bg-modified-soft px-3 py-2.5">
        <DangerTriangleIcon color={theme.modified} size={16} />
        <Text className="flex-1 font-ui text-[13px] leading-5 text-modified">
          Two versions of this note conflict. Choose which version to keep for each
          section.
        </Text>
      </View>

      {segments.map((segment, index) => {
        if (segment.kind === "clean") {
          return (
            <Text
              key={`clean-${index}`}
              className="font-ui text-[16px] leading-[26px] text-foreground"
            >
              {segment.text}
            </Text>
          );
        }

        if (segment.resolution) {
          return (
            <View
              key={segment.id}
              className="gap-1.5 rounded-xl border border-added-line bg-added-soft p-3"
            >
              <View className="flex-row items-center gap-1.5">
                <CheckIcon color={theme.added} size={15} />
                <Text className="font-ui-medium text-[12px] text-added">
                  Resolved — {segment.resolution}
                </Text>
              </View>
              <Text className="font-ui text-[14px] leading-[22px] text-foreground">
                {segment.resolvedText}
              </Text>
            </View>
          );
        }

        return (
          <View key={segment.id} className="gap-2 rounded-xl border border-border bg-card p-3">
            <View className="gap-1 rounded-lg border border-border bg-background p-3">
              <Text className="font-ui-medium text-[12px] text-muted-foreground">
                This device ({segment.localLabel})
              </Text>
              <Text className="font-ui text-[14px] leading-[22px] text-foreground">
                {segment.localText}
              </Text>
            </View>
            <View className="gap-1 rounded-lg border border-primary-line bg-primary-soft p-3">
              <Text className="font-ui-medium text-[12px] text-primary">
                Remote ({segment.remoteLabel})
              </Text>
              <Text className="font-ui text-[14px] leading-[22px] text-foreground">
                {segment.remoteText}
              </Text>
            </View>

            <View className="mt-1 flex-row flex-wrap gap-2">
              {CHOICES.map(({ choice, label }) => (
                <Pressable
                  key={choice}
                  accessibilityRole="button"
                  accessibilityLabel={`${label} for this section`}
                  onPress={() => onResolve(segment.id, choice)}
                  className={`h-10 items-center justify-center rounded-lg px-4 ${
                    choice === "local" ? "bg-primary" : "border border-border bg-card"
                  }`}
                  style={({ pressed }) => [
                    choice !== "local" && pressed && { backgroundColor: theme.accent },
                  ]}
                >
                  <Text
                    className={`font-ui-medium text-[13px] ${
                      choice === "local" ? "text-primary-foreground" : "text-foreground"
                    }`}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}
