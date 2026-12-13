import { AnimatePresence, motion } from "framer-motion";
import { Check, X } from "lucide-react";

export interface ToastMessage {
  id: string;
  text: string;
  undoLabel?: string;
  onUndo?: () => void;
}

export function ToastHost({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4">
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="pointer-events-auto flex items-center gap-3 rounded-[8px] border border-border bg-surface px-3.5 py-2.5 text-[13px] text-text"
          >
            <Check className="h-4 w-4 shrink-0 text-ok-text" strokeWidth={1.75} />
            <span>{toast.text}</span>
            {toast.onUndo && (
              <button
                type="button"
                onClick={() => {
                  toast.onUndo?.();
                  onDismiss();
                }}
                className="rounded-[5px] border border-border bg-raised px-2 py-0.5 text-[12px] font-medium text-accent-text hover:bg-bg"
              >
                {toast.undoLabel ?? "Undo"}
              </button>
            )}
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss"
              className="text-muted hover:text-text"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
