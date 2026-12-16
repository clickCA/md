import { NotebookText } from "lucide-react-native";
import { Text, View } from "react-native";

export default function Index() {
  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      <NotebookText color="#63b3ff" size={40} />
      <Text className="mt-4 text-4xl font-semibold text-foreground">md</Text>
      <Text className="mt-2 text-center text-muted-foreground">
        Expo dev-client scaffold. The vault arrives in later issues.
      </Text>
    </View>
  );
}
