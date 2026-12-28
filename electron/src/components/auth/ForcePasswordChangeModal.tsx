import { useState, type FormEvent } from "react";
import axios from "axios";
import Modal from "../ui/Modal";
import Button from "../ui/Button";
import { Input } from "../ui/Field";
import { Alert } from "../ui/Feedback";
import authApi from "../../api/authApi";
import { useAuthStore, type SessionPayload } from "../../store/authStore";

const MIN_PASSWORD_LENGTH = 8;

export interface ForcePasswordChangeModalProps {
  isOpen: boolean;
  onSuccess: () => void;
}

const ForcePasswordChangeModal = ({ isOpen, onSuccess }: ForcePasswordChangeModalProps) => {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const setSession = useAuthStore((state) => state.setSession);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (!currentPassword || !newPassword || !confirmPassword) {
      setError("All fields are required.");
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setError(`New password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New password and confirmation do not match.");
      return;
    }

    setIsSubmitting(true);
    setError("");

    try {
      const response = await authApi.changePassword(currentPassword, newPassword);
      const data = (response.data as { data: SessionPayload }).data;
      setSession({
        username: data.username,
        role: data.role,
        permissions: data.permissions,
        mustChangePassword: data.mustChangePassword,
      });
      onSuccess();
    } catch (err) {
      const msg =
        axios.isAxiosError<{ message?: string }>(err) && err.response?.data?.message
          ? err.response.data.message
          : "Failed to update password. Please try again.";
      setError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      title="Choose a new password"
      subtitle="Update your password to continue to your workspace."
      size="sm"
      dismissible={false}
      footer={<Button type="submit" form="required-password-change" loading={isSubmitting}>Update password & continue</Button>}
    >
      <form id="required-password-change" onSubmit={handleSubmit} className="space-y-5">
        <Input label="Current password" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
        <Input label="New password" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`} required />
        <Input label="Confirm new password" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required />
        {error && <Alert tone="danger">{error}</Alert>}
      </form>
    </Modal>
  );
};

export default ForcePasswordChangeModal;
