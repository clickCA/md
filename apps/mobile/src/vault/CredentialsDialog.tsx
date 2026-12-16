import { useState } from "react";
import { Text, TextInput, View } from "react-native";

import { KeyRound } from "lucide-react-native";
import type { Creds } from "@md/shared";

import { DialogActions, DialogShell } from "./DialogShell";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSignIn: (creds: Creds) => void;
  /** What the credentials gate — changes the heading/button copy. */
  purpose?: "sync" | "clone";
}

const inputClass =
  "mb-3 w-full rounded-md border border-input bg-muted px-2 py-1.5 text-sm text-foreground";

/**
 * Credentials prompt (#143) — the RN mirror of `@md/ui`'s
 * `CredentialsDialog.tsx`. Submitting hands the pair to the parent,
 * which stores it in `expo-secure-store` and passes it per engine
 * call; the values are never rendered back, logged, or kept in
 * state here beyond this form.
 */
export function CredentialsDialog({ open, onOpenChange, onSignIn, purpose = "sync" }: Props) {
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");

  const submit = () => {
    if (!user || !pass) return;
    onSignIn({ username: user, password: pass });
    onOpenChange(false);
  };

  return (
    <DialogShell open={open} onOpenChange={onOpenChange} overlayId="credentials-dialog">
      <View className="mb-1 flex-row items-center gap-1.5">
        <KeyRound color="#888888" size={14} />
        <Text className="text-sm font-semibold text-foreground">
          {purpose === "clone" ? "Sign in to clone" : "Sign in to sync"}
        </Text>
      </View>
      <Text className="mb-3 text-xs text-muted-foreground">
        The remote needs credentials. For GitHub, use your username and a fine-grained personal
        access token with repository read/write access.
      </Text>
      <Text className="mb-1 text-xs text-muted-foreground">username</Text>
      <TextInput
        value={user}
        onChangeText={setUser}
        accessibilityLabel="Username"
        autoCapitalize="none"
        autoCorrect={false}
        className={inputClass}
      />
      <Text className="mb-1 text-xs text-muted-foreground">password / token</Text>
      <TextInput
        value={pass}
        onChangeText={setPass}
        onSubmitEditing={submit}
        secureTextEntry
        accessibilityLabel="Password"
        autoCapitalize="none"
        autoCorrect={false}
        className="mb-4 w-full rounded-md border border-input bg-muted px-2 py-1.5 text-sm text-foreground"
      />
      <DialogActions
        primaryLabel={purpose === "clone" ? "Sign in & clone" : "Sign in & sync"}
        primaryDisabled={!user || !pass}
        onPrimary={submit}
        onClose={() => onOpenChange(false)}
      />
    </DialogShell>
  );
}
