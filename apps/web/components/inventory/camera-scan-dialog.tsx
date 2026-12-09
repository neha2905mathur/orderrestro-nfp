"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

// BarcodeDetector ships in Chrome on Android - exactly the phone this kitchen
// uses - and reads EAN/UPC/Code128/QR straight from the camera. No library,
// no app install. Where it is missing (some desktop browsers), the same
// dialog falls back to typing the code or using any USB scanner.
type BarcodeDetectorLike = {
  detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]>;
};

export function CameraScanDialog({
  open,
  onOpenChange,
  onResult,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onResult: (code: string) => void;
  title: string;
}) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manual, setManual] = useState("");

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let raf = 0;

    const Detector = (window as { BarcodeDetector?: new (opts?: { formats: string[] }) => BarcodeDetectorLike }).BarcodeDetector;
    if (!Detector) {
      setCameraError(t("This browser cannot read barcodes from the camera. Type the code below instead."));
      return;
    }

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        if (stopped) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        const detector = new Detector({
          formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"],
        });
        const tick = async () => {
          if (stopped) return;
          try {
            if (video.readyState >= 2) {
              const found = await detector.detect(video);
              if (found.length > 0 && found[0].rawValue) {
                onResult(found[0].rawValue);
                onOpenChange(false);
                return;
              }
            }
          } catch {
            // a single failed frame is normal; keep scanning
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch {
        if (!stopped)
          setCameraError(t("Camera did not open. Allow camera access, or type the code below."));
      }
    };
    void start();

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [open, onOpenChange, onResult, t]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {cameraError ? (
          <p role="alert" className="text-sm text-muted-foreground">{cameraError}</p>
        ) : (
          <video
            ref={videoRef}
            muted
            playsInline
            className="aspect-[4/3] w-full rounded-xl bg-black object-cover"
          />
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const code = manual.trim();
            if (!code) return;
            onResult(code);
            onOpenChange(false);
          }}
          className="flex items-center gap-2"
        >
          <Input
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder={t("Or type the code")}
            inputMode="numeric"
          />
          <Button type="submit" variant="outline">
            {t("Use")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
