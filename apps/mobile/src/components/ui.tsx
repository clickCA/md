import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  Text,
  TextInput,
  type PressableProps,
  type TextInputProps,
} from "react-native";

import { SquareTopUpIcon } from "@solar-icons/react-native/linear/square-top-up";
import { GITHUB_URLS } from "@md/core";

import { useTheme } from "../theme/ThemeProvider";

const INPUT_FRAME = "rounded-lg border border-input bg-background";

/** Full-width dialog field used inside `DialogShell` forms. */
export const dialogInputClass = `mb-3 h-11 w-full ${INPUT_FRAME} px-3 py-2 font-ui text-[15px] text-foreground`;
/** Full-width field used inside the Source control panel. */
export const panelInputClass = `h-11 ${INPUT_FRAME} px-3 py-0 font-ui text-[14px] text-foreground`;

/** Themed text field: `label` is its accessibility label; defaults to the dialog input style. */
export function FieldInput({
  label, className = dialogInputClass, ...rest
}: Omit<TextInputProps, "className"> & { label: string; className?: string }) {
  const { theme } = useTheme();
  return (
    <TextInput
      placeholderTextColor={theme["muted-foreground"]}
      accessibilityLabel={label}
      autoCapitalize="none"
      autoCorrect={false}
      className={className}
      {...rest}
    />
  );
}

type ButtonVariant = "primary" | "card" | "outline" | "ghost";
type ButtonPressed = "none" | "accent" | "dim";

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-action",
  card: "border border-border bg-card",
  outline: "border border-border bg-background",
  ghost: "",
};
const BUTTON_TONE: Record<ButtonVariant, string> = {
  primary: "text-action-foreground",
  card: "text-foreground",
  outline: "text-foreground",
  ghost: "text-foreground",
};

interface ButtonProps {
  label: ReactNode;
  accessibilityLabel?: string;
  onPress(): void;
  variant?: ButtonVariant;
  icon?: ReactNode;
  busy?: boolean;
  busyLabel?: string;
  disabled?: boolean;
  disabledOpacity?: "opacity-40" | "opacity-50" | "";
  pressed?: ButtonPressed;
  pill?: boolean;
  className?: string;
  textClassName: string;
  toneClass?: string;
  numberOfLines?: number;
  accessibilityState?: PressableProps["accessibilityState"];
}

/** Shared pressable button: `primary` is the ink action button, `card`/`outline` are bordered. */
export function Button({
  label, accessibilityLabel, onPress, variant = "primary", icon, busy = false, busyLabel,
  disabled = false, disabledOpacity = "opacity-40", pressed = "none", pill = false,
  className = "", textClassName, toneClass, numberOfLines, accessibilityState,
}: ButtonProps) {
  const { theme } = useTheme();
  const isDisabled = disabled || busy;
  const pressedStyle =
    pressed === "none"
      ? undefined
      : ({ pressed: down }: { pressed: boolean }) => [
          down && (pressed === "dim" ? { opacity: 0.85 } : { backgroundColor: theme.accent }),
        ];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (typeof label === "string" ? label : undefined)}
      accessibilityState={accessibilityState}
      disabled={isDisabled}
      onPress={onPress}
      className={`flex-row items-center ${pill ? "rounded-full" : "rounded-lg"} ${
        BUTTON_VARIANT[variant]
      } ${className} ${isDisabled ? disabledOpacity : ""}`}
      style={pressedStyle}
    >
      {busy ? (
        <ActivityIndicator
          size="small"
          color={variant === "primary" ? theme["action-foreground"] : theme.foreground}
        />
      ) : (
        icon
      )}
      <Text
        className={`${textClassName} ${toneClass ?? BUTTON_TONE[variant]}`}
        numberOfLines={numberOfLines}
      >
        {busy ? (busyLabel ?? label) : label}
      </Text>
    </Pressable>
  );
}

type IconButtonProps = Omit<
  PressableProps,
  "accessibilityRole" | "accessibilityLabel" | "className" | "style" | "children"
> & {
  label: string;
  children: ReactNode;
  className: string;
  pressedBg?: "accent" | "sidebar-accent" | "none";
  ripple?: boolean;
};

/** Icon-only pressable with optional pressed tint and Android ripple. */
export function IconButton({
  label, children, className, pressedBg = "accent", ripple = false, ...rest
}: IconButtonProps) {
  const { theme } = useTheme();
  const pressedColor = pressedBg === "none" ? null : theme[pressedBg];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      android_ripple={ripple ? { color: theme.border, borderless: true, radius: 24 } : undefined}
      className={className}
      style={
        pressedColor ? ({ pressed }) => [pressed && { backgroundColor: pressedColor }] : undefined
      }
      {...rest}
    >
      {children}
    </Pressable>
  );
}

/** Underlined accent link with the external-link icon, opening the system browser. */
export function ExternalLink({
  label, accessibilityLabel, url, className, textClassName = "font-ui-medium text-[12px]",
}: {
  label: string;
  accessibilityLabel?: string;
  url: string;
  className: string;
  textClassName?: string;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={() => void Linking.openURL(url).catch(() => undefined)}
      className={className}
    >
      <Text className={`${textClassName} text-primary`} style={{ textDecorationLine: "underline" }}>
        {label}
      </Text>
      <SquareTopUpIcon color={theme.primary} size={13} />
    </Pressable>
  );
}

/** Orange "create a GitHub token" link repeated across the clone/connect forms. */
export function TokenHelpLink({
  label = "Create a token on GitHub",
  accessibilityLabel = "Create a GitHub token",
  className = "mb-1 h-8 flex-row items-center gap-1.5 self-start",
}: {
  label?: string;
  accessibilityLabel?: string;
  className?: string;
}) {
  return (
    <ExternalLink
      label={label}
      accessibilityLabel={accessibilityLabel}
      url={GITHUB_URLS.newToken}
      className={className}
    />
  );
}
