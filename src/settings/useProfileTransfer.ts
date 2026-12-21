import { useCallback, useState, type ChangeEvent } from "react";
import { parseImportedOptions } from "../options/schema";
import { optionsStore, setAllOverlayOptions } from "../options/store";

/** Export the current options to a JSON file, or import them back (validated). */
export function useProfileTransfer() {
    const [importError, setImportError] = useState<string | null>(null);

    const exportProfile = useCallback(() => {
        const blob = new Blob([JSON.stringify(optionsStore.getSnapshot(), null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `beat-saber-overlay-profile-${new Date().toISOString().slice(0, 10)}.json`;
        link.click();
        URL.revokeObjectURL(url);
    }, []);

    const importProfile = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
        const input = event.currentTarget;
        const file = input.files?.[0];
        input.value = ""; // Allow re-importing the same file
        if (!file) return;
        try {
            const parsed = parseImportedOptions(JSON.parse(await file.text()));
            if (!parsed) {
                setImportError("Invalid profile file.");
                return;
            }
            setAllOverlayOptions(parsed);
            setImportError(null);
        } catch {
            setImportError("Invalid profile file.");
        }
    }, []);

    return { exportProfile, importProfile, importError };
}
