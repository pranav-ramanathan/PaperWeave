'use client';

import { useState } from 'react';
import { Button } from '../../components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../components/ui/dialog';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { OverlayRoot } from '../../components/ui/overlay-root';

export default function DeleteAccount({ email }: { email: string }) {
  const [typed, setTyped] = useState('');
  return (
    <OverlayRoot>
      <Dialog onOpenChange={() => setTyped('')}>
        <DialogTrigger asChild>
          <Button variant="destructive" className="danger-rule justify-self-start">
            Delete account
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete account?</DialogTitle>
            <DialogDescription>
              This permanently deletes your account and papers you own alone. Each shared paper you
              own goes to the editor who joined first. If a shared paper has no editor, transfer it
              first.
            </DialogDescription>
          </DialogHeader>
          <form action="/account/manage" method="post" className="grid gap-3">
            <Label htmlFor="confirm-email" className="block [overflow-wrap:anywhere]">
              Type <strong>{email}</strong> to confirm.
            </Label>
            <Input
              id="confirm-email"
              name="email"
              type="email"
              autoComplete="off"
              required
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="submit"
                name="action"
                value="delete"
                disabled={typed.trim().toLowerCase() !== email.toLowerCase()}
                variant="destructive"
                className="border-destructive"
              >
                Delete account
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </OverlayRoot>
  );
}
