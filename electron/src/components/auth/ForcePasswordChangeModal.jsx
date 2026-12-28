import React, { useState } from "react";
import Modal from "../ui/Modal";
import Button from "../ui/Button";
import { Input } from "../ui/Field";
import { Alert } from "../ui/Feedback";
import authApi from "../../api/authApi";
import { useAuthStore } from "../../store/authStore";

const MIN_PASSWORD_LENGTH = 8;

const ForcePasswordChangeModal = ({ isOpen, onSuccess }) => {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const setSession = useAuthStore((state) => state.setSession);


  const handleSubmit = async (e) => {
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
      const { username, role, permissions, mustChangePassword } = response.data.data;
      setSession({ username, role, permissions, mustChangePassword });
      onSuccess();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to update password. Please try again.");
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
