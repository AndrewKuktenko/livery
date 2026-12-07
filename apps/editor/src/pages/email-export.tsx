import type { Template } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { copyLabel, useCopy } from "../clipboard.tsx";
import { useState } from "react";
import { EmailFrame } from "@/components/email-frame";
import { CheckIcon, CopyIcon, DownloadIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import { queryKeys } from "../data.ts";
import { detailsOf } from "../details.ts";
import { useDeveloperDetails } from "../developer-mode.ts";

/**
 * Export HTML (spec #50, under the email's ⋯): the email's HTML as it is now, to move into another
 * tool. By default each personal detail stays as `{{ firstName }}` for that tool to fill in;
 * "Fill in example values" puts the examples in instead, as the preview shows them.
 */
export function ExportHtmlDialog({
  workspaceId,
  template,
  name,
  open,
  onClose,
}: {
  workspaceId: string;
  template: Template;
  name: string;
  open: boolean;
  onClose: () => void;
}) {
  const [examples, setExamples] = useState(false);
  const developer = useDeveloperDetails();
  const { state: copied, copy: copyText } = useCopy(2000);
  const exported = useQuery({
    queryKey: [...queryKeys.preview(workspaceId, template.key), "export", examples],
    queryFn: () =>
      call(
        api(workspaceId).v1.preview.$post({
          json: {
            template: template.key,
            data: examples ? template.sample : unfilled(template),
          },
        }),
      ),
    enabled: open,
    staleTime: 0,
  });
  const html = exported.data?.html;

  function copy() {
    if (html) copyText(html);
  }
  function download() {
    if (!html) return;
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name}.html`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      // HTML is a developer's word: a manager downloads a copy.
      title={developer ? "Export HTML" : "Download a copy"}
      description={
        developer
          ? "This email's HTML as it is now, to use in another tool."
          : "This email as it is now, to use in another tool."
      }
      className="w-[min(46rem,calc(100vw-2rem))]"
    >
      <DialogBody>
        <div className="flex flex-col gap-4">
          {firstKey(template) && (
            <div className="flex items-center gap-1.5 self-start">
              <button
                type="button"
                role="switch"
                aria-checked={examples}
                onClick={() => setExamples((on) => !on)}
                className="relative inline-flex cursor-pointer items-center gap-2 rounded-sm text-left text-sm pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/70"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "relative inline-block h-4 w-7 shrink-0 rounded-full border transition-colors",
                    examples ? "border-primary bg-primary" : "border-field bg-muted",
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-px size-3 rounded-full shadow-sm transition-[left] forced-colors:bg-[ButtonText]",
                      examples
                        ? "left-[calc(100%-0.8125rem)] bg-background"
                        : "left-px bg-foreground/60",
                    )}
                  />
                </span>
                Fill in example values
              </button>
              <InfoTip about="Fill in example values">
                On: each field shows its example, as in the preview. Off:{" "}
                {!developer ? (
                  "each field is left for your other tool to fill in."
                ) : (
                  <>
                    each stays as{" "}
                    <code className="rounded-sm bg-muted px-1 font-mono text-[0.6875rem] text-foreground">
                      {`{{ ${firstKey(template)} }}`}
                    </code>
                    , for your other tool to fill in.
                  </>
                )}
              </InfoTip>
            </div>
          )}
          {exported.error && (
            <p role="alert" className="text-sm text-destructive">
              Couldn't make {developer ? "the HTML" : "your copy"}: {exported.error.message}
            </p>
          )}
          {html ? (
            <EmailFrame
              html={html}
              title={`${name}, as exported`}
              className="h-[min(26rem,50dvh)] w-full rounded-md border"
            />
          ) : (
            !exported.error && (
              <div className="flex h-[min(26rem,50dvh)] items-center justify-center rounded-md border bg-canvas text-sm text-muted-foreground">
                {developer ? "Making the HTML…" : "Making your copy…"}
              </div>
            )
          )}
          {html && (
            <p className="text-xs text-muted-foreground">
              {developer && `${kilobytes(html)} of HTML. `}Images stay where Livery hosts them.
            </p>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" className="mr-auto" onClick={onClose}>
          Close
        </Button>
        <Button variant="outline" disabled={!html} onClick={copy}>
          {copied === "copied" ? (
            <CheckIcon className="size-3.5" />
          ) : (
            <CopyIcon className="size-3.5" />
          )}
          {copyLabel(copied, developer ? "Copy HTML" : "Copy")}
        </Button>
        <Button disabled={!html} onClick={download}>
          <DownloadIcon className="size-3.5" />
          Download
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * The email's details with each plain value as `{{ key }}`, for another tool to fill in. Lists
 * and objects keep their examples: the email repeats or reads inside them.
 */
function unfilled(template: Template): Record<string, unknown> {
  const data: Record<string, unknown> = { ...template.sample };
  for (const detail of detailsOf(template.schema, template.sample)) {
    const example = template.sample[detail.key];
    if (example === undefined || typeof example !== "object" || example === null) {
      data[detail.key] = `{{ ${detail.key} }}`;
    }
  }
  return data;
}

/** The first personal detail's key, to show how details are left; none when it has none. */
function firstKey(template: Template): string | undefined {
  return detailsOf(template.schema, template.sample)[0]?.key;
}

function kilobytes(html: string): string {
  const size = new Blob([html]).size;
  return size < 1024 ? `${String(size)} bytes` : `${(size / 1024).toFixed(0)} KB`;
}
