import { useEffect, useRef, useState } from 'react';
import { Notice } from '../../components/notice';
import { Button } from '../../components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import DirectUpload from '../DirectUpload';
import Once from '../Once';

export default function ImportDialog({
  dropped,
  onClose,
}: {
  dropped?: File;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const busy = progress !== null;

  useEffect(() => {
    const reset = () => setProgress(null);
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);

  // Large archives already have upload progress in DirectUpload. Send smaller ones to
  // the same form action as before, following its redirect to the paper or import report.
  function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const xhr = new XMLHttpRequest();
    setFailed(false);
    setProgress(0);
    const fail = () => {
      setFailed(true);
      window.dispatchEvent(new Event('pageshow')); // release Once and DirectUpload for retry
    };
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) setProgress(e.loaded / e.total);
    };
    xhr.upload.onload = () => setProgress(1);
    xhr.onerror = xhr.ontimeout = fail;
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300 || !xhr.responseURL) return fail();
      window.location.assign(xhr.responseURL);
    };
    xhr.open('POST', form.action);
    xhr.timeout = 150_000;
    xhr.send(new FormData(form));
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        onOpenAutoFocus={() => {
          if (!dropped || !input.current) return;
          const transfer = new DataTransfer();
          transfer.items.add(dropped);
          input.current.files = transfer.files;
          input.current.form?.requestSubmit();
        }}
      >
        <DialogHeader>
          <DialogTitle>Import project</DialogTitle>
          <DialogDescription>
            Upload a ZIP, .tar.gz, .tgz, or .tar archive of a LaTeX project from Overleaf, arXiv,
            Git, or your computer.
          </DialogDescription>
        </DialogHeader>
        <DirectUpload
          action="/api/projects/import"
          kind="zip"
          field="zip"
          className="grid gap-4"
          onSmallFile={send}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="import-zip">Archive file (.zip, .tar.gz, .tgz, .tar)</Label>
            <Input
              ref={input}
              id="import-zip"
              type="file"
              name="zip"
              accept=".zip,.tar.gz,.tgz,.tar,application/zip,application/gzip,application/x-gzip,application/x-tar"
              required
              disabled={busy}
            />
          </div>
          {busy && (
            <div className="grid gap-1.5">
              <p role="status">{progress === 1 ? 'Importing paper…' : 'Uploading archive…'}</p>
              <progress aria-label="Uploaded so far" value={progress} className="w-full" />
            </div>
          )}
          {failed && (
            <Notice kind="error">The import failed. Check your papers before trying again.</Notice>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Once disabled={busy}>Import ZIP or tar</Once>
          </DialogFooter>
        </DirectUpload>
      </DialogContent>
    </Dialog>
  );
}
