import { useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";

import { AltArrowRightIcon } from "@solar-icons/react-native/linear/alt-arrow-right";
import { QuestionCircleIcon } from "@solar-icons/react-native/linear/question-circle";
import { SquareTopUpIcon } from "@solar-icons/react-native/linear/square-top-up";
import { GITHUB_URLS } from "@md/core";

import { useTheme } from "../theme/ThemeProvider";

export type GitHelpMode = "clone" | "connect";

interface HelpSection {
  id: string;
  title: string;
  paragraphs?: string[];
  steps?: string[];
  links?: { label: string; url: string }[];
}

function helpSections(mode: GitHelpMode): HelpSection[] {
  const lastStep: HelpSection =
    mode === "clone"
      ? {
          id: "connect",
          title: "3 · Clone an existing repository",
          steps: [
            "Go back to md and tap Clone from URL….",
            "Paste the repository HTTPS URL. Add your access token for private repositories — public ones work without one.",
            "Tap Clone repository. md downloads the vault to this device (choose a vault name if the default is already taken).",
          ],
        }
      : {
          id: "connect",
          title: "3 · Connect this local vault",
          steps: [
            "In md open Source control and tap Connect GitHub remote.",
            "Paste the repository HTTPS URL and your access token. Keep “Commit & push my notes now” switched on for the first sync.",
            "Tap Connect & push. md commits your notes and uploads them to GitHub; after that use Pull and Commit & push.",
          ],
        };

  return [
    {
      id: "basics",
      title: "The 30-second version",
      paragraphs: [
        "Git keeps a history of snapshots of your vault on this device. A commit is one snapshot; push uploads your snapshots to GitHub and pull brings down changes made on your other devices.",
        "md stores notes as plain files and syncs through an ordinary GitHub repository. A private repository works fine — nothing is public unless you make it public.",
        "You don’t need to know Git commands: tap Connect GitHub account and md can create a private repository, a vault and the first push for you. Google accounts don’t provide Git hosting, so sync uses GitHub.",
      ],
    },
    {
      id: "repo",
      title: "1 · Create an empty repository on GitHub",
      steps: [
        "Sign in at github.com and open github.com/new.",
        "Give it a name such as my-notes, choose Private or Public, and leave “Add a README”, .gitignore and licence switched off.",
        "Tap Create repository, then copy the HTTPS URL (it looks like https://github.com/you/my-notes.git).",
      ],
      links: [{ label: "Open github.com/new", url: GITHUB_URLS.newRepo }],
    },
    {
      id: "token",
      title: "2 · Create an access token",
      steps: [
        "On GitHub open Settings → Developer settings → Personal access tokens → Tokens (classic).",
        "Generate a new token (classic) with the “repo” scope — or a fine-grained token with Contents: Read and write access to your notes repository.",
        "Copy the token (it starts with ghp_ or github_pat_). In md it is kept in the device's secure keychain, never in the vault.",
      ],
      links: [
        { label: "Create a token with the repo scope", url: GITHUB_URLS.newToken },
        { label: "Manage your GitHub tokens", url: GITHUB_URLS.tokens },
      ],
    },
    lastStep,
    {
      id: "daily",
      title: "Everyday sync",
      steps: [
        "Open Source control: Pull first to collect changes from your other devices.",
        "Write a short summary and tap Commit & push to upload this device's changes.",
        "Tap any changed note in Source control to review its line-by-line diff before pushing.",
        "If two devices edited the same note, md opens a conflict resolver so you can keep the local, remote or both sections.",
      ],
      links: [{ label: "GitHub getting-started guide", url: GITHUB_URLS.docs }],
    },
  ];
}

/**
 * Collapsible Git & GitHub guide shown on onboarding and in Source control.
 * One section opens at a time, like a small FAQ dropdown; links open in the
 * system browser.
 */
export function GitHelp({
  mode = "connect",
  label = "How Git & GitHub work",
  defaultExpanded = false,
}: {
  mode?: GitHelpMode;
  label?: string;
  defaultExpanded?: boolean;
}) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [openSection, setOpenSection] = useState<string | null>(null);
  const sections = helpSections(mode);

  const openLink = (url: string) => {
    void Linking.openURL(url).catch(() => undefined);
  };

  return (
    <View className="w-full overflow-hidden rounded-xl border border-border bg-card">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Toggle Git & GitHub guide: ${label}`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        className="h-11 flex-row items-center gap-2 px-3"
      >
        <QuestionCircleIcon color={theme["muted-foreground"]} size={17} />
        <Text className="min-w-0 flex-1 font-ui-medium text-[13px] text-foreground">
          {label}
        </Text>
        <AltArrowRightIcon
          color={theme["muted-foreground"]}
          size={16}
          style={{ transform: [{ rotate: expanded ? "90deg" : "0deg" }] }}
        />
      </Pressable>

      {expanded ? (
        <View className="border-t border-border px-3 pb-1">
          {sections.map((section) => {
            const isOpen = openSection === section.id;
            return (
              <View key={section.id} className="border-b border-border/60 last:border-b-0">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Toggle help: ${section.title}`}
                  accessibilityState={{ expanded: isOpen }}
                  onPress={() => setOpenSection(isOpen ? null : section.id)}
                  className="flex-row items-center gap-2 py-2.5"
                >
                  <Text className="min-w-0 flex-1 font-ui-medium text-[13px] text-foreground">
                    {section.title}
                  </Text>
                  <AltArrowRightIcon
                    color={theme["muted-foreground"]}
                    size={15}
                    style={{ transform: [{ rotate: isOpen ? "90deg" : "0deg" }] }}
                  />
                </Pressable>
                {isOpen ? (
                  <View className="gap-2 pb-3">
                    {section.paragraphs?.map((paragraph) => (
                      <Text
                        key={paragraph}
                        className="font-ui text-[12.5px] leading-5 text-muted-foreground"
                      >
                        {paragraph}
                      </Text>
                    ))}
                    {section.steps?.map((step, index) => (
                      <View key={step} className="flex-row gap-2">
                        <Text
                          numberOfLines={1}
                          className="w-6 font-code-medium text-[12px] leading-5 text-primary"
                        >
                          {index + 1}.
                        </Text>
                        <Text className="min-w-0 flex-1 font-ui text-[12.5px] leading-5 text-muted-foreground">
                          {step}
                        </Text>
                      </View>
                    ))}
                    {section.links?.map((link) => (
                      <Pressable
                        key={link.url}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${link.label}`}
                        onPress={() => openLink(link.url)}
                        className="h-8 flex-row items-center gap-1.5"
                      >
                        <Text
                          className="font-ui-medium text-[12.5px] text-primary"
                          style={{ textDecorationLine: "underline" }}
                        >
                          {link.label}
                        </Text>
                        <SquareTopUpIcon color={theme.primary} size={13} />
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
