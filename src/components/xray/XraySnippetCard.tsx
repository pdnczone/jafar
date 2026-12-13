import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy, Terminal } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface XraySnippetCardProps {
  domain: string;
}

export function XraySnippetCard({ domain }: XraySnippetCardProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const snippet = JSON.stringify(
    {
      security: "reality",
      realitySettings: {
        show: false,
        dest: `${domain}:443`,
        xver: 0,
        serverNames: [domain],
        privateKey: "<YOUR_X25519_PRIVATE_KEY>",
        shortIds: ["", "0123456789abcdef"],
      },
    },
    null,
    2
  );

  const handleCopy = async () => {
    await navigator.clipboard.writeText(snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Terminal className="h-4 w-4 text-primary" />
          {t("results.xraySnippet")}
        </CardTitle>
        <Button size="sm" variant="outline" onClick={handleCopy}>
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              {t("results.copied")}
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              {t("results.copy")}
            </>
          )}
        </Button>
      </CardHeader>
      <CardContent>
        <pre
          dir="ltr"
          className="overflow-x-auto rounded-lg border border-border/70 bg-background/80 p-3.5 font-mono text-xs leading-relaxed text-emerald-300/95"
        >
          {snippet}
        </pre>
      </CardContent>
    </Card>
  );
}
