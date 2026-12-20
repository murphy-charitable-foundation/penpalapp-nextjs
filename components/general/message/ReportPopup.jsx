"use client";

import { useState } from "react";
import { getAuth } from "firebase/auth";
import Dialog from "../Dialog";
import { logError } from "../../../app/utils/analytics";

const ReportPopup = ({
  setShowPopup,
  setShowConfirmReportPopup,
  sender,
  messageSummary,
}) => {
  const [status, setStatus] = useState("idle");
  const sending = status === "sending";

  function close() {
    if (!sending) setShowPopup(false);
  }

  async function submitReport() {
    if (sending) return;
    setStatus("sending");
    try {
      const user = getAuth().currentUser;
      if (!user) {
        setStatus("signed-out");
        return;
      }

      const token = await user.getIdToken(true);
      const currentUrl = `${window.location.origin}${window.location.pathname}`;
      const response = await fetch("/api/report", {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          receiver_email: user.email,
          currentUrl,
          sender,
          messageSummary,
        }),
      });

      if (!response.ok) throw new Error(`Report failed (HTTP ${response.status})`);

      setShowPopup(false);
      setShowConfirmReportPopup(true);
    } catch (error) {
      setStatus("failed");
      logError(error, { description: "Could not submit message report" });
    }
  }

  return (
    <Dialog
      isOpen={true}
      onClose={close}
      variant="confirmation"
      title="Are you sure that you want to report this message?"
      content={
        status === "failed" ? (
          <p role="alert">We couldn’t confirm your report. Please try again.</p>
        ) : status === "signed-out" ? (
          <p role="alert">Please sign in again to report this message.</p>
        ) : (
          <p role="status">{sending ? "Sending your report…" : "You can’t undo this action."}</p>
        )
      }
      titleClassName="text-red-500"
      buttons={[
        {
          text: "Cancel",
          onClick: close,
          disabled: sending,
          variant: "secondary",
          className: "flex-1",
        },
        {
          text: status === "failed" ? "Try again" : "Report",
          onClick: submitReport,
          disabled: sending,
          variant: "primary",
          className: "flex-1",
        },
      ]}
    />
  );
};

export default ReportPopup;
