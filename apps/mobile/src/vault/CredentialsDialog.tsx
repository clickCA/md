import { useState } from "react";
import { Text, TextInput, View } from "react-native";

import { KeyRound } from "lucide-react-native";
import type { Creds } from "@md/shared";

import { useTheme } from "../theme/ThemeProvider";
import { DialogActions, DialogShell } from "./DialogShell";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSignIn: (creds: Creds) => void;
  purpose?: "sync" | "clone";
}

const inputClass =
  "mb-3 w-full rounded-md border border-input bg-muted px-2 py-2 font-ui text-sm text-foreground";

export function CredentialsDialog({ open, onOpenChange, onSignIn, purpose = "sync" }: Props) {
  const { theme } = useTheme();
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
        <KeyRound color={theme.foreground} size={14} />
        <Text className="font-ui-semibold text-sm text-foreground">
          {purpose === "clone" ? "Sign in to clone" : "Sign in to sync"}
        </Text>
      </View>
      <Text className="mb-3 font-ui text-xs text-muted-foreground">
        The remote needs credentials. For GitHub, use your username and a fine-grained personal
        access token with repository read/write access.
      </Text>
      <Text className="mb-1 font-ui text-xs text-muted-foreground">username</Text>
      <TextInput
        value={user}
        onChangeText={setUser}
        accessibilityLabel="Username"
        autoCapitalize="none"
        autoCorrect={false}
        className={inputClass}
      />
      <Text className="mb-1 font-ui text-xs text-muted-foreground">password / token</Text>
      <TextInput
        value={pass}
        onChangeText={setPass}
        onSubmitEditing={submit}
        secureTextEntry
        accessibilityLabel="Password"
        autoCapitalize="none"
        autoCorrect={false}
        className="mb-4 w-full rounded-md border border-input bg-muted px-2 py-2 font-ui text-sm text-foreground"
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
