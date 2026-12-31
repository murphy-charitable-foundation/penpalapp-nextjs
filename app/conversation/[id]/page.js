"use client";

import { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { db } from "../../firebaseConfig";
import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  updateDoc,
  setDoc,
  query,
  where,
  orderBy,
  getDocs,
} from "firebase/firestore";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { useUser } from "../../../contexts/UserContext";
import { authPathForCurrentPage, conversationAccess, conversationIdFromPath } from "../../utils/authNavigation";
import {
  fetchRecipients,
  fetchDraft,
  getMessageSummary,
} from "../../utils/conversationsFunctions";
import { getUserPfp } from "../../utils/avatarUtils";

import {
  createAttachmentFromFile,
  deleteMessageAttachment,
  formatFileSize,
  getCachedAttachmentQueue,
  getCompletedAttachmentFileNamesForSave,
  getDroppedAttachmentFiles,
  getMessageAttachmentFileNames,
  getAvailableAttachmentFileName,
  isFileDrag,
  resolveMessageAttachmentPreview,
  restoreAttachmentQueue,
  sanitizeFileName,
  uploadAttachmentFile,
  validateAttachmentFiles,
} from "../../utils/attachments";
import { createAttachmentSelection } from "../../utils/attachmentSelection";
import { createAttachmentUploadQueue } from "../../utils/attachmentUploadQueue";
import { formatTimestamp } from "../../utils/dateHelpers";
import ProfileImage from "../../../components/general/ProfileImage";
import { FaExclamationCircle } from "react-icons/fa";
import ReportPopup from "../../../components/general/message/ReportPopup";
import ConfirmReportPopup from "../../../components/general/message/ConfirmReportPopup";
import MessageAttachments, {
  AttachmentViewer,
} from "../../../components/general/message/MessageAttachments";
import { usePathname, useRouter } from "next/navigation";
import MessagesSkeleton from "../../../components/loading/MessagesSkeleton";
import Image from "next/image";
import Dialog from "../../../components/general/Dialog";
import { PageContainer } from "../../../components/general/PageContainer";
import { PageBackground } from "../../../components/general/PageBackground";
import {
  AlertTriangle,
  FileText,
  Film,
  Image as ImageIcon,
  Mic,
  Paperclip,
  Trash2,
  Play,
} from "lucide-react";
import AudioRecorder from "../../../components/media/AudioRecorder";
import { logButtonEvent, logError } from "../../utils/analytics";
import { usePageAnalytics } from "../../useAnalytics";

const attachmentFileNamesToSave = (attachments) =>
  getCompletedAttachmentFileNamesForSave(attachments);

const getMessageContentForSave = (content) => (content ?? "").trim();

const isAttachmentProcessing = ({ status }) => status !== "done" && status !== "error";

const reviewStatuses = {
  approved: "Approved",
  pending_review: "Pending review",
  rejected: "Rejected",
};

export default function Page() {
  const id = conversationIdFromPath(usePathname());
  const { user, userType } = useUser();
  usePageAnalytics("/conversation/[id]");
  return (
    <Conversation
      key={JSON.stringify([id, user?.uid])}
      id={id}
      user={user}
      userType={userType}
    />
  );
}

function Conversation({ id, user, userType }) {
  const canComposeByRole =
    !!user?.uid &&
    !!userType &&
    userType !== "admin" &&
    userType !== "Unknown Type";

  const router = useRouter();
  const messagesEndRef = useRef(null);
  const textAreaRef = useRef(null);
  const imageInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const filesInputRef = useRef(null);
  const messageContentRef = useRef("");
  const pendingAttachmentsRef = useRef([]);
  const attachmentAbortControllersRef = useRef(new Map());
  const [enqueueUpload] = useState(() => createAttachmentUploadQueue());
  const activeAttachmentFileNamesRef = useRef(new Set());
  const deletingDraftAttachmentFileNamesRef = useRef(new Set());
  const draftRef = useRef(null);
  const draftSaveQueueRef = useRef(Promise.resolve());
  const draftAttachmentViewerRef = useRef(null);
  const draftAttachmentPreviewCacheRef = useRef(new Map());
  const draftAttachmentPreviewRequestRef = useRef(0);
  const editingMessageIdRef = useRef(null);
  const editSessionUploadFileNamesRef = useRef(new Set());
  const editSessionUploadPromisesRef = useRef(new Set());
  const dragDepthRef = useRef(0);

  const [userRef, setUserRef] = useState(null);
  const [userLocation, setUserLocation] = useState("");
  const [profileImage, setProfileImage] = useState("");

  const [messageContent, setMessageContent] = useState("");
  const [draft, setDraftState] = useState(null);
  const setDraft = useCallback((nextDraft) => {
    draftRef.current = nextDraft;
    setDraftState(nextDraft);
  }, []);
  const [hasDraftContent, setHasDraftContent] = useState(false);

  const [editingMessageId, setEditingMessageIdState] = useState(null);
  const setEditingMessageId = useCallback((messageId) => {
    editingMessageIdRef.current = messageId;
    setEditingMessageIdState(messageId);
  }, []);
  const [editingMessageOriginalContent, setEditingMessageOriginalContent] =
    useState("");

  const [allMessages, setAllMessages] = useState([]);
  const [recipients, setRecipients] = useState([]);
  const [recipientName, setRecipientName] = useState("");
  const [messagesRef, setMessagesRef] = useState(null);

  const [isLoading, setIsLoading] = useState(true);
  const [access, setAccess] = useState(null);
  const readOnly = access === "review";
  const canUserSendMessages = access === "member" && canComposeByRole;
  const [isSending, setIsSending] = useState(false);
  const [showCloseDialog, setShowCloseDialog] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState([]);
  const [isEditing, setIsEditing] = useState(false);

  const [isSendButtonDisabled, setIsSendButtonDisabled] = useState(false);
  const [isUpdatingFirebase, setIsUpdatingFirebase] = useState(false);

  const [showReportPopup, setShowReportPopup] = useState(false);
  const [showConfirmReportPopup, setShowConfirmReportPopup] = useState(false);
  const [reportMessageSummary, setReportMessageSummary] = useState(null);
  const [reportSender, setReportSender] = useState(null);
  const [showAudioRecorder, setShowAudioRecorder] = useState(false);

  const [pendingAttachments, setPendingAttachments] = useState([]);
  const [attachmentErrors, setAttachmentErrors] = useState([]);
  const [isDraggingAttachments, setIsDraggingAttachments] = useState(false);
  const [composerBusy, setComposerBusy] = useState(false);
  const [attachmentSelection] = useState(() =>
    createAttachmentSelection(validateAttachmentFiles, setComposerBusy),
  );
  const [queuedAttachmentDeletes, setQueuedAttachmentDeletes] = useState([]);
  const [attachmentToDelete, setAttachmentToDelete] = useState(null);
  const [showAttachmentDeleteDialog, setShowAttachmentDeleteDialog] = useState(false);
  const [draftAttachmentViewer, setDraftAttachmentViewer] = useState(null);
  const [isDraftAttachmentViewerOpen, setIsDraftAttachmentViewerOpen] =
    useState(false);

  const [draftTimer, setDraftTimer] = useState(null);

  useEffect(() => {
    if (!showAttachmentDeleteDialog) return;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setAttachmentToDelete(null);
        setShowAttachmentDeleteDialog(false);
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showAttachmentDeleteDialog]);

  useEffect(() => {
    messageContentRef.current = messageContent;
  }, [messageContent]);

  useEffect(() => {
    pendingAttachmentsRef.current = pendingAttachments;
  }, [pendingAttachments]);

  useLayoutEffect(() => {
    const controllers = attachmentAbortControllersRef.current;
    return () => {
      attachmentSelection.cancel();
      for (const controller of controllers.values()) controller.abort();
    };
  }, [attachmentSelection]);

  useEffect(() => {
    const preventFileNavigation = (event) => {
      if (!isFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      if (event.type === "drop") {
        dragDepthRef.current = 0;
        setIsDraggingAttachments(false);
      }
    };
    window.addEventListener("dragover", preventFileNavigation);
    window.addEventListener("drop", preventFileNavigation);
    return () => {
      window.removeEventListener("dragover", preventFileNavigation);
      window.removeEventListener("drop", preventFileNavigation);
    };
  }, []);

  useEffect(() => {
    const previewCache = draftAttachmentPreviewCacheRef.current;

    return () => {
      draftAttachmentPreviewRequestRef.current += 1;

      for (const attachment of previewCache.values()) {
        if (attachment.revokeDownloadUrl) {
          URL.revokeObjectURL(attachment.downloadUrl);
        }
      }

      previewCache.clear();
    };
  }, []);

  useEffect(() => {
    const activeClientKeys = new Set(
      pendingAttachments.map((attachment) => attachment.clientKey),
    );
    let removedSelectedAttachment = false;

    for (const [clientKey, attachment] of
      draftAttachmentPreviewCacheRef.current.entries()) {
      if (activeClientKeys.has(clientKey)) continue;

      if (attachment.revokeDownloadUrl) {
        URL.revokeObjectURL(attachment.downloadUrl);
      }

      draftAttachmentPreviewCacheRef.current.delete(clientKey);
      removedSelectedAttachment ||=
        draftAttachmentViewerRef.current?.clientKey === clientKey;
    }

    if (removedSelectedAttachment) {
      draftAttachmentPreviewRequestRef.current += 1;
      draftAttachmentViewerRef.current = null;
      setDraftAttachmentViewer(null);
      setIsDraftAttachmentViewerOpen(false);
    }
  }, [pendingAttachments]);

  const scrollToBottom = (instant = false) => {
    messagesEndRef.current?.scrollIntoView({
      behavior: instant ? "auto" : "smooth",
      block: "end",
    });
  };

  const getAttachmentIcon = (mediaKind) => {
    if (mediaKind === "image") return <ImageIcon size={18} className="text-emerald-700" />;
    if (mediaKind === "video") return <Film size={18} className="text-emerald-700" />;
    if (mediaKind === "audio") return <Play size={18} className="text-emerald-700" />;
    if (mediaKind === "pdf") return <FileText size={18} className="text-emerald-700" />;
    return <Paperclip size={18} className="text-emerald-700" />;
  };

  const replaceDraftAttachmentViewer = useCallback((nextAttachment) => {
    draftAttachmentViewerRef.current = nextAttachment;
    setDraftAttachmentViewer(nextAttachment);
    setIsDraftAttachmentViewerOpen(Boolean(nextAttachment));
  }, []);

  const closeDraftAttachmentViewer = useCallback(() => {
    draftAttachmentPreviewRequestRef.current += 1;
    setIsDraftAttachmentViewerOpen(false);
  }, []);

  const handleOpenDraftAttachment = useCallback(
    async (attachment) => {
      if (!attachment) return;

      const cachedPreview = draftAttachmentPreviewCacheRef.current.get(
        attachment.clientKey,
      );

      if (cachedPreview) {
        replaceDraftAttachmentViewer(cachedPreview);
        return;
      }

      const requestId = draftAttachmentPreviewRequestRef.current + 1;
      draftAttachmentPreviewRequestRef.current = requestId;

      if (attachment.file) {
        const downloadUrl = URL.createObjectURL(attachment.file);

        if (draftAttachmentPreviewRequestRef.current !== requestId) {
          URL.revokeObjectURL(downloadUrl);
          return;
        }

        const previewAttachment = {
          ...attachment,
          downloadUrl,
          revokeDownloadUrl: true,
        };

        draftAttachmentPreviewCacheRef.current.set(
          attachment.clientKey,
          previewAttachment,
        );
        replaceDraftAttachmentViewer(previewAttachment);
        return;
      }

      const messageId = editingMessageId || draftRef.current?.id;
      if (!messageId) return;

      try {
        const resolvedAttachment = await resolveMessageAttachmentPreview({
          conversationId: id,
          messageId,
          fileName: attachment.fileName,
        });

        if (
          draftAttachmentPreviewRequestRef.current !== requestId ||
          !resolvedAttachment?.downloadUrl
        ) {
          return;
        }

        const previewAttachment = {
          ...resolvedAttachment,
          clientKey: attachment.clientKey,
        };

        draftAttachmentPreviewCacheRef.current.set(
          attachment.clientKey,
          previewAttachment,
        );
        replaceDraftAttachmentViewer(previewAttachment);
      } catch (error) {
        logError(error, {
          description: "Failed to preview draft attachment",
        });
      }
    },
    [editingMessageId, id, replaceDraftAttachmentViewer],
  );

  const updateAttachment = (clientKey, patch) => {
    const updatedAttachments = pendingAttachmentsRef.current.map((item) =>
      item.clientKey === clientKey ? { ...item, ...patch } : item,
    );
    pendingAttachmentsRef.current = updatedAttachments;
    setPendingAttachments(updatedAttachments);
  };

  const removeAttachment = (clientKey) => {
    const controller = attachmentAbortControllersRef.current.get(clientKey);
    controller?.abort();
    attachmentAbortControllersRef.current.delete(clientKey);

    if (draftAttachmentViewerRef.current?.clientKey === clientKey) {
      closeDraftAttachmentViewer();
    }

    const remainingAttachments = pendingAttachmentsRef.current.filter(
      (item) => item.clientKey !== clientKey,
    );
    pendingAttachmentsRef.current = remainingAttachments;
    setPendingAttachments(remainingAttachments);
  };

  const hasAttachmentFileName = (fileName) => {
    if (pendingAttachmentsRef.current.some(
      (item) => item.status !== "error" && item.fileName === fileName,
    )) return true;

    if (!editingMessageId) return deletingDraftAttachmentFileNamesRef.current.has(fileName);
    // Removed edit attachments still belong to the message until the edit is saved.
    const message = allMessages.find((item) => item.id === editingMessageId);
    return editSessionUploadFileNamesRef.current.has(fileName) ||
      getMessageAttachmentFileNames(message).includes(fileName);
  };

  const uploadAttachment = async (attachment, signal) => {
    if (!attachment || !user?.uid || !messagesRef) {
      updateAttachment(attachment?.clientKey, { status: "error" });
      return;
    }

    const isEditingExistingMessage = Boolean(editingMessageId);
    let targetMessageId = editingMessageId;

    if (!isEditingExistingMessage) {
      let draftMessage;

      try {
        draftMessage = await saveDraft(messageContentRef.current);
        if (signal.aborted) return;
      } catch (error) {
        updateAttachment(attachment.clientKey, { status: "error" });
        return;
      }

      if (!draftMessage?.id) {
        updateAttachment(attachment.clientKey, { status: "error" });
        return;
      }

      targetMessageId = draftMessage.id;
    }

    if (!targetMessageId) {
      updateAttachment(attachment.clientKey, { status: "error" });
      return;
    }

    const editUploadFileNames = editSessionUploadFileNamesRef.current;
    const activeFileNames = activeAttachmentFileNamesRef.current;
    let convertedFileName;
    await uploadAttachmentFile({
      attachment,
      signal,
      conversationId: id,
      messageId: targetMessageId,
      onUpdate: updateAttachment,
      reserveFileName: (fileName) => {
        // The original name was reserved when the file was queued.
        if (fileName === attachment.fileName) return fileName;
        convertedFileName = getAvailableAttachmentFileName(
          fileName,
          (name) => activeFileNames.has(name) || hasAttachmentFileName(name),
        );
        activeFileNames.add(convertedFileName);
        return convertedFileName;
      },
      onDuplicate: (fileName) => {
        removeAttachment(attachment.clientKey);
        alert(`A file named "${fileName}" has already been uploaded.`);
      },
      onComplete: async (fileName) => {
        // Storage has finished. A later navigation must not delete a file
        // while the draft write that references it is completing.
        attachmentAbortControllersRef.current.delete(attachment.clientKey);
        if (isEditingExistingMessage) {
          editUploadFileNames.add(fileName);
          return;
        }
        try {
          await saveDraft(
            messageContentRef.current,
            () => pendingAttachmentsRef.current,
            targetMessageId,
          );
        } catch (error) {
          logError(error, {
            description: "Failed to save draft after attachment upload:",
          });
        }
      },
    }).finally(() => {
      if (convertedFileName) activeFileNames.delete(convertedFileName);
    });
  };

  const handleAddAttachment = ({ file, mediaKind, preserveOriginalAudio }) => {
    if (!canUserSendMessages) return;

    const fileName = sanitizeFileName(file.name);
    if (activeAttachmentFileNamesRef.current.has(fileName)) {
      alert(`Please wait for the previous upload of "${fileName}" to finish.`);
      return;
    }

    if (hasAttachmentFileName(fileName)) {
      alert(`A file named "${fileName}" has already been uploaded.`);
      return;
    }

    const newAttachment = createAttachmentFromFile(file, mediaKind, preserveOriginalAudio);
    activeAttachmentFileNamesRef.current.add(fileName);
    const controller = new AbortController();
    attachmentAbortControllersRef.current.set(newAttachment.clientKey, controller);
    pendingAttachmentsRef.current = [
      ...pendingAttachmentsRef.current,
      newAttachment,
    ];
    setPendingAttachments(pendingAttachmentsRef.current);
    setIsEditing(true);
    setHasDraftContent(true);
    const upload = enqueueUpload(
      () => uploadAttachment(newAttachment, controller.signal),
      controller.signal,
    ).catch((error) => {
      if (!controller.signal.aborted) {
        updateAttachment(newAttachment.clientKey, { status: "error" });
        logError(error, { description: "Failed to upload attachment" });
      }
    }).finally(() => {
      activeAttachmentFileNamesRef.current.delete(fileName);
      attachmentAbortControllersRef.current.delete(newAttachment.clientKey);
      editSessionUploadPromisesRef.current.delete(upload);
    });
    if (editingMessageId) editSessionUploadPromisesRef.current.add(upload);
  };

  const openFilePicker = (inputRef) => {
    if (!user?.uid) return handleRequireLogin();
    inputRef.current?.click();
  };

  const selectAttachmentFiles = (files, rejected = false) => {
    if (!files?.length && !rejected) return;
    if (!user?.uid) return handleRequireLogin();
    if (composerBusy || isSending) {
      setAttachmentErrors(["Please wait for the current action to finish."]);
      return;
    }
    setAttachmentErrors([]);
    return attachmentSelection.select(files, {
      onAdd: handleAddAttachment,
      onErrors: (errors) => setAttachmentErrors([
        ...(rejected ? ["Folders and unreadable files cannot be attached."] : []),
        ...errors,
      ]),
    });
  };

  const handleAttachmentFiles = (event) => {
    selectAttachmentFiles(event.currentTarget.files);
    event.currentTarget.value = "";
  };

  const handleAttachmentDragEnter = (event) => {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingAttachments(true);
  };

  const handleAttachmentDragLeave = (event) => {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingAttachments(false);
  };

  const handleAttachmentDrop = (event) => {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingAttachments(false);
    const { files, rejected } = getDroppedAttachmentFiles(event.dataTransfer);
    if (files.length || rejected) selectAttachmentFiles(files, rejected);
    else setAttachmentErrors(["No readable files were dropped."]);
  };

  const handleRequestDeleteAttachment = (attachment) => {
    setAttachmentToDelete(attachment);
    setShowAttachmentDeleteDialog(true);
  };

  const handleConfirmDeleteAttachment = async () => {
    const att = pendingAttachmentsRef.current.find(
      (item) => item.clientKey === attachmentToDelete?.clientKey,
    );
    if (!att || isSending) {
      setAttachmentToDelete(null);
      setShowAttachmentDeleteDialog(false);
      return;
    }

    const deleteFromDraft = !editingMessageId && att.status === "done";
    const deletingDraftFileNames = deletingDraftAttachmentFileNamesRef.current;
    if (deleteFromDraft) deletingDraftFileNames.add(att.fileName);

    try {
      if (!deleteFromDraft) {
        // Cancel unfinished uploads locally. Edits delete stored files on save.
        removeAttachment(att.clientKey);
        if (editingMessageId && att.status === "done") {
          setQueuedAttachmentDeletes((current) => [...current, att.fileName]);
        }
        const hasContent =
          Boolean(messageContent.trim()) || pendingAttachmentsRef.current.length > 0;
        setHasDraftContent(hasContent);
        if (!hasContent && !editingMessageId) setIsEditing(false);
        return;
      }

      // Leave the file in the composer and Storage until Firestore confirms
      // the change to this specific draft. Other uploads may finish in the queue.
      const draftId = draftRef.current?.id;
      if (!draftId) return;
      const savedDraft = await saveDraft(
        messageContent,
        () => pendingAttachmentsRef.current.filter(
          (item) => item.clientKey !== att.clientKey,
        ),
        draftId,
      );
      if (savedDraft?.id !== draftId || draftRef.current?.id !== draftId) return;

      removeAttachment(att.clientKey);
      await deleteMessageAttachment({
        conversationId: id,
        messageId: draftId,
        fileName: att.fileName,
      });
    } catch (error) {
      logError(error, {
        description: "Error during attachment deletion",
      });
      if (error?.code === "storage/unauthorized") {
        alert("The attachment was removed from the draft, but permission to delete the stored file was denied.");
      }
    } finally {
      if (deleteFromDraft) deletingDraftFileNames.delete(att.fileName);
      setAttachmentToDelete(null);
      setShowAttachmentDeleteDialog(false);
    }
  };

  const hasUploadingAttachments = pendingAttachments.some(
    (attachment) => attachment.status !== "done",
  );

  const clearPendingAttachments = useCallback(() => {
    closeDraftAttachmentViewer();
    pendingAttachmentsRef.current = [];
    setPendingAttachments([]);
    setAttachmentErrors([]);
  }, [closeDraftAttachmentViewer]);

  const deleteEditSessionUploads = useCallback(async () => {
    const messageId = editingMessageIdRef.current;

    if (!messageId) return;

    for (const controller of attachmentAbortControllersRef.current.values()) controller.abort();
    await Promise.allSettled([...editSessionUploadPromisesRef.current]);

    const fileNames = [...editSessionUploadFileNamesRef.current];
    if (fileNames.length === 0) return;

    await Promise.allSettled(
      fileNames.map((fileName) =>
        deleteMessageAttachment({
          conversationId: id,
          messageId,
          fileName,
        }),
      ),
    );
    editSessionUploadFileNamesRef.current.clear();
  }, [id]);

  const performSaveDraft = useCallback(
    async (
      content,
      draftAttachments,
      targetDraftId = null,
    ) => {
      if (!canUserSendMessages || !user?.uid || !messagesRef || isSending) {
        return null;
      }

      setIsUpdatingFirebase(true);

      const messageUserRef = userRef || doc(db, "users", user.uid);
      const trimmedContent = getMessageContentForSave(content);
      const currentTime = new Date();

      const draftData = {
        sent_by: messageUserRef,
        content: trimmedContent,
        status: "draft",
        drafted_at: serverTimestamp(),
        unread: true,
        attachments: attachmentFileNamesToSave(draftAttachments),
      };
      // The composer expects a Date. Only Firestore receives the server timestamp.
      const localDraft = (id) => ({ ...draftData, id, drafted_at: currentTime });

      try {
        let existingDraft = targetDraftId
          ? { id: targetDraftId }
          : draftRef.current;

        if (!existingDraft?.id) {
          existingDraft = await fetchDraft(id, messageUserRef, false);

          if (existingDraft) {
            setDraft(existingDraft);
          }
        }

        const draftDocRef = existingDraft?.id
          ? doc(messagesRef, existingDraft.id)
          : doc(messagesRef);
        if (existingDraft?.id) {
          await updateDoc(draftDocRef, draftData);
        } else {
          await setDoc(draftDocRef, draftData);
        }
        const savedDraft = localDraft(draftDocRef.id);
        setDraft(savedDraft);

        const hasContent = Boolean(trimmedContent);
        const hasAnyLocalAttachments = draftAttachments.length > 0;
        setHasDraftContent(hasContent || hasAnyLocalAttachments);

        if (!hasContent && !hasAnyLocalAttachments && isEditing) {
          setIsEditing(false);
        }

        return savedDraft;
      } catch (error) {
        logError(error, {
          description: "saveDraft error",
        });

        if (error?.code === "permission-denied") {
          alert("Permission denied. Please check your access rights.");
        } else if (error?.code === "not-found") {
          setDraft(null);

          if (
            trimmedContent ||
            attachmentFileNamesToSave(draftAttachments)?.length > 0
          ) {
            try {
              const newDraftRef = targetDraftId
                ? doc(messagesRef, targetDraftId)
                : doc(messagesRef);
              await setDoc(newDraftRef, draftData);
              const savedDraft = localDraft(newDraftRef.id);
              setDraft(savedDraft);
              const hasContent = Boolean(trimmedContent);
              const hasAnyLocalAttachments = draftAttachments.length > 0;
              setHasDraftContent(hasContent || hasAnyLocalAttachments);

              if (!hasContent && !hasAnyLocalAttachments && isEditing) {
                setIsEditing(false);
              }

              return savedDraft;
            } catch (retryError) {
              logError(retryError, {
                description: "Retry Error:",
              });
            }
          }
        }

        throw error;
      } finally {
        setIsUpdatingFirebase(false);
      }
    },
    [
      user,
      canUserSendMessages,
      messagesRef,
      isSending,
      userRef,
      isEditing,
      id,
      setDraft,
    ]
  );

  const saveDraft = useCallback(
    (
      content,
      draftAttachments = () => pendingAttachmentsRef.current,
      targetDraftId = null,
    ) => {
      const runSave = () => {
        const attachments =
          typeof draftAttachments === "function"
            ? draftAttachments()
            : draftAttachments;

        return performSaveDraft(content, attachments, targetDraftId);
      };
      const queuedSave = draftSaveQueueRef.current.then(
        runSave,
        runSave,
      );

      draftSaveQueueRef.current = queuedSave.catch(() => null);
      return queuedSave;
    },
    [performSaveDraft],
  );

  const handleMessageChange = async (e) => {
    if (!canUserSendMessages) return;

    const newContent = e.target.value;

    setMessageContent(newContent);
    const trimmedContent = newContent.trim();

    if (draftTimer) {
      clearTimeout(draftTimer);
      setDraftTimer(null);
    }

    if (trimmedContent.length > 0) {
      setIsEditing(true);
      setHasDraftContent(true);

      if (!editingMessageId) {
        const timer = setTimeout(async () => {
          try {
            await saveDraft(newContent);
          } catch (error) {
            logError(error, {
              description: "Failed to auto-save draft:",
            });
          }
        }, 1000);

        setDraftTimer(timer);
      }
    } else {
      const hasAttachments = pendingAttachments.length > 0;
      setHasDraftContent(hasAttachments);
      setIsEditing(hasAttachments);

      if (!editingMessageId) {
        setIsSendButtonDisabled(true);

        try {
          await saveDraft(newContent);
          setIsSendButtonDisabled(false);
        } catch (error) {
          logError(error, {
            description: "Failed to save empty draft:",
          });

          setTimeout(() => {
            setIsSendButtonDisabled(false);
          }, 3000);
        }
      }
    }
  };

  const handleUpdateMessage = async () => {
    if (!canUserSendMessages) return;

    const nextContent = getMessageContentForSave(messageContent);
    const hasAttachments =
      attachmentFileNamesToSave(pendingAttachments)?.length > 0;

    if (!nextContent && !hasAttachments) {
      alert("Please enter a message");
      return;
    }

    if (isSending || !editingMessageId) {
      return;
    }

    logButtonEvent("Update message clicked", "/conversation/[id]");

    setIsSending(true);

    try {
      if (!user?.uid || !messagesRef) {
        throw new Error("Missing required dependencies: user or messagesRef");
      }

      const currentTime = new Date();
      const messageRef = doc(messagesRef, editingMessageId);
      const updatedAttachmentFileNames =
        attachmentFileNamesToSave(pendingAttachments);

      const updateData = {
        content: nextContent,
        attachments: updatedAttachmentFileNames,
        created_at: serverTimestamp(),
      };

      await updateDoc(messageRef, updateData);
      editSessionUploadFileNamesRef.current.clear();

      if (queuedAttachmentDeletes.length > 0) {
        await Promise.allSettled(
          queuedAttachmentDeletes.map((fileName) =>
            deleteMessageAttachment({
              conversationId: id,
              messageId: editingMessageId,
              fileName,
            }),
          ),
        );
      }

      const messageUserRef = userRef || doc(db, "users", user.uid);
      const existingDraft = await fetchDraft(id, messageUserRef, false);
      const restoredDraftAttachments = existingDraft
        ? await restoreAttachmentQueue({
            conversationId: id,
            messageId: existingDraft.id,
            fileNames: existingDraft.attachments,
          })
        : [];
      const hasRestoredDraftContent =
        Boolean(existingDraft?.content?.trim()) ||
        restoredDraftAttachments.length > 0;

      if (existingDraft && hasRestoredDraftContent) {
        setDraft(existingDraft);
        setMessageContent(existingDraft.content);
        setPendingAttachments(restoredDraftAttachments);
        setHasDraftContent(hasRestoredDraftContent);
        setIsEditing(true);
      } else {
        setMessageContent("");
        setDraft(null);
        setHasDraftContent(false);
        setIsEditing(false);
        clearPendingAttachments();
      }

      setEditingMessageId(null);
      setEditingMessageOriginalContent("");
      setAttachmentErrors([]);
      setQueuedAttachmentDeletes([]);
      setSelectedMessageIds([]);

      setAllMessages((prev) => {
        return prev.map((msg) => {
          if (msg.id === editingMessageId) {
            return {
              ...msg,
              content: nextContent,
              attachments: updatedAttachmentFileNames,
              created_at: currentTime,
            };
          }
          return msg;
        });
      });

      setTimeout(() => {
        scrollToBottom(true);
      }, 100);
    } catch (error) {
      logError(error, {
        description: "handleUpdateMessage error",
      });

      if (error?.code === "permission-denied") {
        alert(
          "Permission denied. Please check your access rights to this conversation.",
        );
      } else if (error?.code === "unauthenticated") {
        alert("You are not authenticated. Please log in again.");
      } else {
        alert("Failed to update message. Please try again.");
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleSendMessage = async () => {
    if (!canUserSendMessages) return;

    if (pendingAttachmentsRef.current.some((item) => item.status !== "done")) return;
    if (editingMessageId) {
      return handleUpdateMessage();
    }

    const trimmedContent = getMessageContentForSave(messageContent);
    const hasAttachments =
      attachmentFileNamesToSave(pendingAttachments)?.length > 0;

    if (!trimmedContent && !hasAttachments) {
      alert("Please enter a message");
      return;
    }

    if (isSending) {
      return;
    }

    logButtonEvent("Send message clicked", "/conversation/[id]");

    if (draftTimer) {
      clearTimeout(draftTimer);
      setDraftTimer(null);
    }

    setIsSending(true);

    try {
      if (!user?.uid || !messagesRef) {
        throw new Error("Missing required dependencies: user or messagesRef");
      }

      await draftSaveQueueRef.current;

      const messageUserRef = userRef || doc(db, "users", user.uid);
      const currentTime = new Date();
      const currentDraft = draftRef.current;

      const messageData = {
        sent_by: messageUserRef,
        content: trimmedContent,
        status: "pending_review",
        created_at: serverTimestamp(),
        unread: true,
      };

      let messageRef;

      const attachmentFileNames = attachmentFileNamesToSave(pendingAttachments);
      const messageDataWithAttachments = {
        ...messageData,
        attachments: attachmentFileNames,
      };

      if (currentDraft?.id) {
        messageRef = doc(messagesRef, currentDraft.id);

        await updateDoc(messageRef, messageDataWithAttachments);
      } else {
        messageRef = doc(messagesRef);
        await setDoc(messageRef, messageDataWithAttachments);
      }
      // Clear states
      setMessageContent("");
      setDraft(null);
      setHasDraftContent(false);
      setIsEditing(false);
      clearPendingAttachments();

      const messageWithId = {
        ...messageDataWithAttachments,
        created_at: currentTime,
        id: messageRef.id,
        sent_by: { id: user.uid },
      };

      setAllMessages((prev) => [...prev, messageWithId]);

      setTimeout(() => {
        scrollToBottom(true);
      }, 100);
    } catch (error) {
      if (error?.code === "permission-denied") {
        alert(
          "Permission denied. Please check your access rights to this conversation.",
        );
      } else if (error?.code === "unauthenticated") {
        alert("You are not authenticated. Please log in again.");
      } else {
        alert("Failed to send message. Please try again.");
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleRequireLogin = () => {
    const shouldLogin = window.confirm(
      "You must be logged in to send media. Go to login now?"
    );

    if (shouldLogin) {
      router.replace(authPathForCurrentPage());
    }
  };

  const handleAudioRecordComplete = ({ blob, fileName }) => {
    const audioFile = new File(
      [blob],
      fileName,
      {
        type: blob?.type || "audio/webm",
      },
    );

    handleAddAttachment({ file: audioFile, mediaKind: "audio" });
    setShowAudioRecorder(false);
  };

  const handleCloseMessage = async () => {
    logButtonEvent("Close conversation clicked", "/conversation/[id]");

    if (isSendButtonDisabled || isUpdatingFirebase) {
      return;
    }
    if (!editingMessageId && pendingAttachmentsRef.current.some(isAttachmentProcessing)) return;

    const trimmedMessageContent = messageContent.trim();
    const hasAttachments = pendingAttachments.length > 0;

    if (editingMessageId) {
      const hasEditChanges =
        trimmedMessageContent !== editingMessageOriginalContent.trim() ||
        editSessionUploadFileNamesRef.current.size > 0 ||
        editSessionUploadPromisesRef.current.size > 0 ||
        queuedAttachmentDeletes.length > 0;

      if (hasEditChanges) {
        setShowCloseDialog(true);
      } else {
        await deleteEditSessionUploads();
        setMessageContent("");
        setEditingMessageId(null);
        setEditingMessageOriginalContent("");
        setQueuedAttachmentDeletes([]);
        setIsEditing(false);
        setHasDraftContent(false);
        setSelectedMessageIds([]);
        clearPendingAttachments();
        router.push("/inbox");
      }
      return;
    }

    if (isEditing) {
      try {
        await saveDraft(messageContent);
      } catch (error) {
        logError(error, {
          description: "Failed to save state before close:",
        });
      }
    }

    if (trimmedMessageContent.length > 0 || hasAttachments) {
      setShowCloseDialog(true);
    } else {
      router.push("/inbox");
    }
  };

  const handleConfirmClose = async () => {
    logButtonEvent("Confirm close dialog clicked", "/conversation/[id]");
    if (!editingMessageId && pendingAttachmentsRef.current.some(isAttachmentProcessing)) return;
    setShowCloseDialog(false);

    if (editingMessageId) {
      await deleteEditSessionUploads();
      setMessageContent("");
      setEditingMessageId(null);
      setEditingMessageOriginalContent("");
      setQueuedAttachmentDeletes([]);
      setIsEditing(false);
      setHasDraftContent(false);
      setSelectedMessageIds([]);
    }

    clearPendingAttachments();
    router.push("/inbox");
  };

  const handleContinueEditing = () => {
    logButtonEvent("Stay on page clicked", "/conversation/[id]");
    setShowCloseDialog(false);
    setIsEditing(true);

    setTimeout(() => {
      textAreaRef.current?.focus();
    }, 100);
  };

  // FIXED: Save draft before switching to edit mode
  const handleEditMessage = async (message) => {
    if (!canUserSendMessages) return;

    if (
      editingMessageIdRef.current ||
      pendingAttachmentsRef.current.some((attachment) => attachment.status !== "done") ||
      message.status !== "pending_review" ||
      message.sent_by?.id !== user?.uid
    ) {
      return;
    }

    if (messageContent.trim().length > 0) {
      try {
        await saveDraft(messageContent);
      } catch (error) {
        logError(error, {
          description: "Failed to save draft before editing message",
        });

        const confirmSwitch = window.confirm(
          "Failed to save your draft. Do you want to continue editing this message? Your current draft may be lost.",
        );

        if (!confirmSwitch) {
          return;
        }
      }
    }

    const attachmentFileNames = getMessageAttachmentFileNames(message);
    const cachedAttachments = getCachedAttachmentQueue({
      conversationId: id,
      messageId: message.id,
      fileNames: attachmentFileNames,
    });

    setAttachmentErrors([]);
    setEditingMessageId(message.id);
    setEditingMessageOriginalContent(message.content);
    setMessageContent(message.content);
    setPendingAttachments(cachedAttachments);
    setQueuedAttachmentDeletes([]);
    setIsEditing(true);
    setHasDraftContent(
      Boolean(message.content?.trim()) || cachedAttachments.length > 0,
    );
    setSelectedMessageIds([]);

    setTimeout(() => {
      textAreaRef.current?.focus();
      if (textAreaRef.current) {
        const length = textAreaRef.current.value.length;
        textAreaRef.current.setSelectionRange(length, length);
      }
    }, 100);

    const restoredAttachments = await restoreAttachmentQueue({
      conversationId: id,
      messageId: message.id,
      fileNames: attachmentFileNames,
    });

    if (editingMessageIdRef.current !== message.id) return;

    setPendingAttachments(restoredAttachments);
    setHasDraftContent(
      Boolean(message.content?.trim()) || restoredAttachments.length > 0,
    );
  };

  const handleReplyClick = async () => {
    if (!canUserSendMessages) return;

    logButtonEvent("Reply composer clicked", "/conversation/[id]");
    if (editingMessageIdRef.current) return;
    setIsEditing(true);

    // Preserve local unsent/in-flight attachment state instead of replacing
    // it with potentially stale draft data from Firestore.
    const hasLocalComposerState =
      Boolean(messageContent.trim()) || pendingAttachments.length > 0;

    if (hasLocalComposerState) {
      setHasDraftContent(true);

      setTimeout(() => {
        textAreaRef.current?.focus();
        if (textAreaRef.current) {
          const length = textAreaRef.current.value.length;
          textAreaRef.current.setSelectionRange(length, length);
        }
      }, 100);

      return;
    }

    if (!draft?.id) {
      try {
        const messageUserRef = userRef || doc(db, "users", user?.uid);
        const existingDraft = await fetchDraft(id, messageUserRef, false);

        if (existingDraft) {
          const restoredAttachments = await restoreAttachmentQueue({
            conversationId: id,
            messageId: existingDraft.id,
            fileNames: existingDraft.attachments,
          });

          setDraft(existingDraft);
          setMessageContent(existingDraft.content || "");
          setPendingAttachments(restoredAttachments);
          setHasDraftContent(
            Boolean(existingDraft.content?.trim()) || restoredAttachments.length > 0,
          );
        } else {
          setMessageContent("");
          setPendingAttachments([]);
          setHasDraftContent(false);
        }
      } catch (error) {
        logError(error, {
          description: "Error fetching draft",
        });
        setMessageContent("");
        setPendingAttachments([]);
        setHasDraftContent(false);
      }
    } else {
      setMessageContent(draft.content || "");
      const restoredAttachments = await restoreAttachmentQueue({
        conversationId: id,
        messageId: draft.id,
        fileNames: draft.attachments,
      });
      setPendingAttachments(restoredAttachments);
      setHasDraftContent(
        Boolean(draft.content?.trim()) || restoredAttachments.length > 0,
      );
    }

    setTimeout(() => {
      textAreaRef.current?.focus();
      if (textAreaRef.current) {
        const length = textAreaRef.current.value.length;
        textAreaRef.current.setSelectionRange(length, length);
      }
    }, 100);
  };

  useEffect(() => {
    const auth = getAuth();
    let disposed = false;

    const clearSensitiveState = () => {
      setUserRef(null);
      setUserLocation("");
      setProfileImage("");

      setAllMessages([]);
      setRecipients([]);
      setRecipientName("");
      setMessagesRef(null);

      setMessageContent("");
      setDraft(null);
      setHasDraftContent(false);
      clearPendingAttachments();

      setEditingMessageId(null);
      setEditingMessageOriginalContent("");

      setShowCloseDialog(false);
      setSelectedMessageIds([]);
      setIsEditing(false);

      setIsSending(false);
      setIsSendButtonDisabled(true);
      setIsUpdatingFirebase(false);

      setShowReportPopup(false);
      setShowConfirmReportPopup(false);
      setReportMessageSummary(null);
      setReportSender(null);
    };

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setIsLoading(true);
      setAccess(null);

      if (!currentUser) {
        clearSensitiveState();
        return;
      }

      const isCurrent = () => !disposed && auth.currentUser?.uid === currentUser.uid;
      const initializeData = async () => {
        try {
          if (!id) return;
          const conversationRef = doc(db, "conversations", id);
          const conversationDoc = await getDoc(conversationRef);
          if (!isCurrent()) return;
          if (!conversationDoc.exists()) return;

          const userDocRef = doc(db, "users", currentUser.uid);
          const userDoc = await getDoc(userDocRef);
          if (!isCurrent()) return;
          // Require a fresh role for access outside the user's own conversations.
          const mode = conversationAccess(
            conversationDoc.data(),
            currentUser.uid,
            userDoc.metadata?.fromCache ? null : userDoc.data()?.user_type,
          );
          if (!mode) return;
          const reviewing = mode === "review";
          if (!reviewing) setUserRef(userDocRef);
          if (!reviewing && userDoc.exists()) {
            const userData = userDoc.data();

            if (userData.location) {
              setUserLocation(userData.location);
            }

            try {
              const downloaded = await getUserPfp(currentUser.uid);
              setProfileImage(downloaded || "");
            } catch (error) {
              logError(error, {
                description: "Failed to load profile image",
              });
              setProfileImage("");
            }
          }

          const fetchedRecipients = await fetchRecipients(id);
          if (!isCurrent()) return;
          setRecipients(fetchedRecipients || []);

          if (fetchedRecipients?.length > 0) {
            const rn = `${fetchedRecipients[0].first_name} ${fetchedRecipients[0].last_name}`;
            setRecipientName(rn);
          }

          const lRef = collection(conversationRef, "messages");
          if (!reviewing) setMessagesRef(lRef);

          const draftData = !reviewing && canComposeByRole
            ? await fetchDraft(id, userDocRef, false)
            : null;

          if (draftData && draftData.status === "draft") {
            const restoredAttachments = await restoreAttachmentQueue({
              conversationId: id,
              messageId: draftData.id,
              fileNames: draftData.attachments,
            });

            setDraft(draftData);

            const draftContent = draftData.content || "";
            const hasContent = Boolean(draftContent.trim());
            const hasAttachments = restoredAttachments.length > 0;

            setMessageContent(draftContent);
            setPendingAttachments(restoredAttachments);
            setHasDraftContent(hasContent || hasAttachments);

            if (hasContent || hasAttachments) {
              setIsEditing(true);
              setTimeout(() => {
                textAreaRef.current?.focus();
                const length = draftContent.length;
                textAreaRef.current?.setSelectionRange(length, length);
              }, 100);
            } else {
              setIsEditing(false);
            }
          } else {
            setMessageContent("");
            setDraft(null);
            setHasDraftContent(false);
          }

          if (reviewing || fetchedRecipients?.length > 0) {
            const statusFilter = reviewing
              ? where("status", "in", Object.keys(reviewStatuses))
              : where("status", "==", "approved");
            const queries = [query(lRef, statusFilter, orderBy("created_at", "asc"))];
            if (!reviewing) {
              queries.unshift(query(lRef, where("sent_by", "==", userDocRef), orderBy("created_at", "asc")));
            }
            const snapshots = await Promise.all(queries.map((q) => getDocs(q)));
            if (!isCurrent()) return;

            const all = [];

            const pushDocs = (snap) => {
              snap.forEach((docSnap) => {
                if (docSnap.data().status === "draft") {
                  return;
                }

                const msg = {
                  id: docSnap.id,
                  ...docSnap.data(),
                  created_at: docSnap.data().created_at?.toDate(),
                  drafted_at: docSnap.data().drafted_at?.toDate(),
                };

                if (msg.sent_by?.path) {
                  msg.sent_by = {
                    id: msg.sent_by.path.split("/")[1],
                  };
                }

                all.push(msg);
              });
            };

            snapshots.forEach(pushDocs);

            const unique = Array.from(
              new Map(all.map((m) => [m.id, m])).values()
            );

            const sortedMessages = unique.sort(
              (a, b) => a.created_at - b.created_at
            );

            const messagesWithSenderInfo = await Promise.all(
              sortedMessages.map(async (message) => {
                if (message.sent_by?.id !== currentUser.uid) {
                  const recipient = fetchedRecipients.find(
                    (r) => r.id === message.sent_by?.id
                  );

                  if (recipient) {
                    message.senderLocation = recipient.location || "";
                  }

                  if (!reviewing && message?.unread) {
                    await updateDoc(doc(lRef, message.id), {
                      unread: false,
                    });
                  }
                }

                return message;
              })
            );

            setAllMessages(messagesWithSenderInfo);
          } else {
            setAllMessages([]);
          }
          if (isCurrent()) setAccess(mode);
        } catch (error) {
          if (!isCurrent() || error.code === "permission-denied") return;
          setAccess("error");
          logError(error, { description: "Failed to load conversation" });
        } finally {
          if (isCurrent()) {
            setIsLoading(false);
            setIsSendButtonDisabled(false);
          }
        }
      };

      await initializeData();
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [canComposeByRole, clearPendingAttachments, id, setDraft, setEditingMessageId]);

  useEffect(() => {
    return () => {
      if (draftTimer) {
        clearTimeout(draftTimer);
      }
    };
  }, [draftTimer]);

  useEffect(() => {
    scrollToBottom();
  }, [allMessages, isEditing]);

  if (isLoading) {
    return <MessagesSkeleton />;
  }

  if (!access || access === "error") {
    const failed = access === "error";
    const openInbox = () => router.replace("/inbox");
    return (
      <Dialog
        isOpen
        onClose={openInbox}
        title={failed ? "Couldn’t load conversation" : "Conversation unavailable"}
        content={failed
          ? "Check your connection and try again."
          : "This conversation may have been removed or shared with another account."}
        buttons={[
          { text: "Open inbox", onClick: openInbox, variant: "secondary" },
          failed
            ? { text: "Try again", onClick: () => window.location.reload() }
            : { text: "Choose account", onClick: () => router.replace(authPathForCurrentPage("/choose-account")) },
        ]}
      />
    );
  }

  const selectMessage = (messageId) => {
    setSelectedMessageIds((selectedIds) =>
      selectedIds.includes(messageId)
        ? selectedIds.filter((selectedId) => selectedId !== messageId)
        : [...selectedIds, messageId],
    );
  };

  const truncateMessage = (message) => {
    if (!message) return "";
    if (message.length <= 30) {
      return message;
    }
    return `${message.substring(0, 30)}...`;
  };

  const getSenderLocation = (message) => {
    const isSenderUser =
      message.sent_by?.id === user?.uid ||
      message.sent_by?.path === `users/${user?.uid}`;

    if (isSenderUser) {
      return userLocation || "";
    }

    const sender = recipients.find(
      (recipient) => recipient.id === message.sent_by?.id,
    );

    return message.senderLocation || sender?.location || "";
  };

  const draftActionDisabled = composerBusy || showAudioRecorder;
  const waitingForDraftUploads = !editingMessageId && pendingAttachments.some(isAttachmentProcessing);
  const canSendMessage = () => {
    return (
      canUserSendMessages &&
      (messageContent.trim().length > 0 || pendingAttachments.length > 0) &&
      !isSending &&
      !draftActionDisabled &&
      !hasUploadingAttachments
    );
  };

  return (
    <PageBackground className="bg-gray-100 h-screen flex flex-col overflow-hidden">
      <PageContainer
        width="compactXS"
        padding="none"
        center={false}
        className="min-h-[100dvh] flex flex-col bg-white rounded-2xl shadow-lg overflow-hidden"
      >
        {/* ===== HEADER ===== */}
        <div className="bg-blue-100 p-4 flex items-center justify-between border-b min-h-[64px]">
          <button
            disabled={draftActionDisabled || waitingForDraftUploads}
            onClick={readOnly
              ? () => router.push("/admin")
              : () => attachmentSelection.runTransition(handleCloseMessage)}
            className="text-gray-700 cursor-pointer hover:text-gray-900 pl-3 disabled:opacity-50"
            title={waitingForDraftUploads ? "Waiting for attachments to save to your draft" : "Close conversation"}
          >
            X
          </button>

          {readOnly ? (
            <span className="text-sm font-medium text-blue-900">Admin view · Read-only</span>
          ) : (
            <div className="w-10 h-10 flex items-center justify-center">
              {isSendButtonDisabled || isUpdatingFirebase ? (
                <div className="w-6 h-6 flex items-center justify-center">
                  <div className="w-4 h-4 border-2 border-gray-400 border-t-blue-600 rounded-full animate-spin"></div>
                </div>
              ) : (
                <button
                  onClick={() => attachmentSelection.runTransition(handleSendMessage)}
                  disabled={!isEditing || !canSendMessage()}
                  className={`p-1 ${
                    !isEditing || !canSendMessage()
                      ? "cursor-not-allowed opacity-50"
                      : "hover:bg-blue-200 rounded"
                  }`}
                  style={{ visibility: isEditing ? "visible" : "hidden" }}
                >
                  <Image
                    src="/send-message-icon.png"
                    alt={editingMessageId ? "Update message" : "Send message"}
                    width={32}
                    height={33}
                    style={{ width: 30, height: "auto" }}
                    className="object-contain"
                    id="send-message"
                  />
                </button>
              )}
            </div>
          )}
        </div>

        {/* ===== EDITING BANNER ===== */}
        {editingMessageId && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 min-h-[44px] flex items-center justify-between">
            <div className="flex items-center text-amber-800 text-sm min-w-0">
              <span className="mr-2 shrink-0" aria-hidden="true">
                ✏️
              </span>
              <span className="whitespace-nowrap truncate">
                Editing message
              </span>
            </div>

            <button
              disabled={draftActionDisabled}
              onClick={() => attachmentSelection.runTransition(async () => {
                const messageUserRef = userRef || doc(db, "users", user?.uid);

                await deleteEditSessionUploads();
                setAttachmentErrors([]);

                try {
                  const existingDraft = await fetchDraft(id, messageUserRef, false);
                  const restoredDraftAttachments = existingDraft
                    ? await restoreAttachmentQueue({
                        conversationId: id,
                        messageId: existingDraft.id,
                        fileNames: existingDraft.attachments,
                      })
                    : [];
                  const hasRestoredDraftContent =
                    Boolean(existingDraft?.content?.trim()) ||
                    restoredDraftAttachments.length > 0;

                  if (existingDraft && hasRestoredDraftContent) {
                    setDraft(existingDraft);
                    setMessageContent(existingDraft.content);
                    setPendingAttachments(restoredDraftAttachments);
                    setQueuedAttachmentDeletes([]);
                    setHasDraftContent(hasRestoredDraftContent);
                    setIsEditing(true);
                  } else {
                    setMessageContent("");
                    setDraft(null);
                    clearPendingAttachments();
                    setQueuedAttachmentDeletes([]);
                    setHasDraftContent(false);
                    setIsEditing(false);
                  }
                } catch {
                  setMessageContent("");
                  setDraft(null);
                  clearPendingAttachments();
                  setQueuedAttachmentDeletes([]);
                  setHasDraftContent(false);
                  setIsEditing(false);
                }

                setEditingMessageId(null);
                setEditingMessageOriginalContent("");
                setSelectedMessageIds([]);
              })}
              className="text-amber-600 hover:text-amber-800 text-sm underline shrink-0 whitespace-nowrap disabled:opacity-50"
            >
              {/* Keep banner height consistent while editing */}
              Cancel
            </button>
          </div>
        )}

        {/* ===== MESSAGES ===== */}
        <div className="flex-1 overflow-y-auto bg-gray-100">
          {readOnly && !allMessages.length && (
            <p className="p-6 text-center text-gray-600">No submitted messages to review.</p>
          )}
          {allMessages.map((message, index) => {
            const messageId = message.id;
            const isSelected = selectedMessageIds.includes(messageId);
            const isSenderUser = message.sent_by?.id === user?.uid;
            const sender = recipients.find(
              (recipient) => recipient.id === message.sent_by?.id,
            );
            const location = getSenderLocation(message);

            return (
              <div key={messageId}>
                <div
                  className={`border-b border-gray-200 ${
                    isSelected ? "bg-white" : "bg-gray-50"
                  } ${index % 2 === 0 ? "bg-white" : "bg-gray-50"}`}
                >
                  <div
                    className="px-4 py-3"
                    onClick={() => selectMessage(messageId)}
                  >
                    <div className="flex items-center">
                      <div className="shrink-0">
                        <ProfileImage
                          photo_uri={
                            isSenderUser
                              ? profileImage
                              : sender?.pfp
                          }
                          name={isSenderUser ? "Me" : sender?.first_name}
                          size={12}
                        />
                      </div>

                      <div className="flex-1">
                        <div className="flex items-center">
                          <span className="font-bold text-black">
                            {isSenderUser
                              ? "Me"
                              : `${sender?.first_name ?? "Unknown"} ${sender?.last_name ?? ""}`.trim()}
                          </span>
                          {location && (
                            <span className="text-black ml-2 text-sm">
                              {location}
                            </span>
                          )}
                        </div>
                        <div className="text-gray-800">
                          {isSelected ? "" : truncateMessage(message.content)}
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1">
                        {readOnly && (
                          <span className="text-xs font-medium text-blue-900">
                            {reviewStatuses[message.status]}
                          </span>
                        )}
                        <div className="text-gray-500 text-sm">
                          {formatTimestamp(message.created_at)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {isSelected && (
                    <div className="px-4 pb-3">
                      <div className="ml-16 relative">
                        <p className="text-gray-800 whitespace-pre-wrap">
                          {message.content}
                        </p>

                        <MessageAttachments
                          conversationId={id}
                          messageId={message.id}
                          fileNames={message.attachments}
                        />

                        {!readOnly && <div className="flex items-center justify-end w-full">
                          {!isSenderUser && (
                            <button
                              onClick={async (e) => {
                                e.stopPropagation();
                                const messageSummary = await getMessageSummary(
                                  message,
                                  id,
                                  message.id,
                                );

                                setReportSender(message.sent_by?.id);
                                setReportMessageSummary(messageSummary);
                                setShowReportPopup(true);
                                logButtonEvent(
                                  "Report message clicked!",
                                  "/conversation/[id]",
                                );
                              }}
                              className="text-xs text-gray-500 hover:text-gray-700 flex items-center"
                            >
                              <FaExclamationCircle className="mr-1" size={10} />
                              Report
                            </button>
                          )}

                          {/* STATUS BANNER */}
                          {isSenderUser && (
                            <>
                              {/* REJECTED */}
                              {isSenderUser &&
                                message.status === "rejected" && (
                                  <div className="bg-red-50 border border-red-300 rounded-lg p-3 mb-2">
                                    <div className="flex items-start text-red-700 font-semibold">
                                      <AlertTriangle className="w-5 h-5 mr-2 mt-0.5" />
                                      <div>
                                        <div>
                                          Your message was not sent for the
                                          following reason:
                                        </div>

                                        {message.rejection_reason && (
                                          <div className="text-sm font-semibold mt-2">
                                            {message.rejection_reason}
                                          </div>
                                        )}

                                        {message.rejection_feedback && (
                                          <div className="text-sm text-red-500 mt-1 whitespace-pre-wrap">
                                            {message.rejection_feedback}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                )}

                              {/* APPROVED → GREEN CHECK */}
                              {message.status === "approved" && (
                                <span className="text-green-500 text-lg font-bold flex justify-end w-full">
                                  ✓
                                </span>
                              )}

                              {/* PENDING REVIEW → GRAY DASHED CHECK */}
                              {canUserSendMessages && message.status === "pending_review" && (
                                <div className="flex items-center justify-end w-full">
                                  {/* Wrapper so the check can stick to the button */}
                                  <div className="relative inline-flex">
                                    <button
                                      disabled={draftActionDisabled || hasUploadingAttachments || Boolean(editingMessageId)}
                                      onClick={(e) => {
                                        e.stopPropagation();

                                        attachmentSelection.runTransition(() => handleEditMessage(message));
                                        logButtonEvent(
                                          "Edit message clicked!",
                                          "/conversation/[id]",
                                        );
                                      }}
                                      className="absolute -bottom-0.5 right-7 bg-blue-600 text-white text-xs px-2 py-1 rounded-full transition-colors hover:bg-blue-700 disabled:opacity-50"
                                      title="Edit message"
                                    >
                                      Edit
                                    </button>

                                    {/* Check badge in bottom-right of the button */}
                                    <div className="w-5 h-5 rounded-full border-2 border-gray-400 border-dashed flex items-center justify-center">
                                      <span className="text-gray-400 text-xs font-bold">
                                        ✓
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                        </div>}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={messagesEndRef} />
        </div>

        {/* ===== REPLY ===== */}
        {canUserSendMessages && (
        <div
          className={`bg-white ${isDraggingAttachments ? "ring-2 ring-inset ring-cyan-500" : ""}`}
          onDragEnter={handleAttachmentDragEnter}
          onDragLeave={handleAttachmentDragLeave}
          onDragOver={(event) => {
            if (!isFileDrag(event.dataTransfer)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }}
          onDrop={handleAttachmentDrop}
        >
          <div className="flex items-center justify-center px-4 py-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={composerBusy}
                onClick={() => openFilePicker(imageInputRef)}
                className="p-2 bg-slate-100 rounded-full hover:bg-slate-200 transition-colors"
                title="Send photo"
              >
                <ImageIcon size={18} className="text-slate-600" />
              </button>
              <button
                type="button"
                disabled={composerBusy}
                onClick={() => openFilePicker(videoInputRef)}
                className="p-2 bg-slate-100 rounded-full hover:bg-slate-200 transition-colors"
                title="Send video"
              >
                <Film size={18} className="text-slate-600" />
              </button>
              <button
                type="button"
                disabled={composerBusy}
                onClick={() => openFilePicker(filesInputRef)}
                className="p-2 bg-slate-100 rounded-full hover:bg-slate-200 transition-colors"
                aria-label="Attach files (images, videos, audio, or PDFs)"
                title="Attach files (images, videos, audio, or PDFs)"
              >
                <Paperclip size={18} className="text-slate-600" />
              </button>
              <button
                type="button"
                disabled={composerBusy}
                onClick={() => setShowAudioRecorder((prev) => !prev)}
                aria-expanded={showAudioRecorder}
                className={`p-2 rounded-full transition-colors ${
                  showAudioRecorder
                    ? "bg-blue-600 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
                title={showAudioRecorder ? "Close voice recorder" : "Record voice message"}
              >
                <Mic size={18} />
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between px-4 py-2">
            <div className="flex items-center">
              <Image
                src="/arrow-left.png"
                alt="Back"
                width={20}
                height={20}
                className="mr-2"
              />
              <span className="text-gray-700">To {recipientName}</span>
            </div>
          </div>

          {showAudioRecorder && (
            <div className="px-4 pb-2">
              <AudioRecorder
                onRecordingComplete={handleAudioRecordComplete}
                onRequireLogin={handleRequireLogin}
              />
            </div>
          )}

          {pendingAttachments.length > 0 && (
            <div className="px-4 pb-3 space-y-2">
              {pendingAttachments.map((attachment) => (
                <div
                  key={attachment.clientKey}
                  className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-3"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenDraftAttachment(attachment)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    title="Preview attachment"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-100">
                      {getAttachmentIcon(attachment.mediaKind)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-emerald-900 truncate">
                        {attachment.fileName}
                      </div>
                      <div className="text-xs text-emerald-700">
                        {formatFileSize(attachment.byteSize)}
                        {attachment.status === "pending" && " • Queued"}
                        {attachment.status === "compressing" && " • Compressing..."}
                        {attachment.status === "uploading" && " • Uploading..."}
                        {attachment.status === "error" && " • Upload failed"}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={composerBusy}
                    onClick={() => handleRequestDeleteAttachment(attachment)}
                    className="text-emerald-700 hover:text-emerald-900"
                    title="Delete attachment"
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleAttachmentFiles}
          />
          <input
            ref={videoInputRef}
            type="file"
            accept="video/*"
            multiple
            className="hidden"
            onChange={handleAttachmentFiles}
          />
          <input
            ref={filesInputRef}
            type="file"
            accept="image/*,video/*,audio/*,application/pdf,.pdf"
            multiple
            className="hidden"
            onChange={handleAttachmentFiles}
          />
          {attachmentErrors.length > 0 && (
            <div
              role="alert"
              className="mx-4 mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              <ul>
                {attachmentErrors.map((error, index) => <li key={index}>{error}</li>)}
              </ul>
            </div>
          )}

          {!isEditing ? (
            <div className="p-4">
              <button
                type="button"
                disabled={draftActionDisabled}
                className="w-full p-3 border border-cyan-500 rounded-md text-left text-gray-500 cursor-text"
                onClick={() => attachmentSelection.runTransition(handleReplyClick)}
              >
                {hasDraftContent
                  ? "Continue draft..."
                  : "Reply to the message..."}
              </button>
            </div>
          ) : (
            <div className="p-4 relative" style={{ height: "40vh" }}>
              <textarea
                ref={textAreaRef}
                readOnly={composerBusy}
                className="w-full h-full p-3 focus:outline-none resize-none text-black bg-white"
                placeholder={
                  editingMessageId
                    ? "Edit your message..."
                    : "Write your message..."
                }
                value={messageContent}
                onChange={handleMessageChange}
              />
            </div>
          )}
        </div>
        )}

        {/* ===== POPUPS ===== */}
        {showCloseDialog && (
          <Dialog
            isOpen={showCloseDialog}
            onClose={handleContinueEditing}
            variant="closeDialog"
            closeOnOverlay={false}
            containerClassName="max-h-[80vh] overflow-auto"
            title={editingMessageId ? "Discard changes?" : "Close this message?"}
            subtitle={
              editingMessageId
                ? "Your changes will not be saved."
                : "Your message will be saved as a draft."
            }
            buttons={[
              {
                text: "Stay on page",
                onClick: handleContinueEditing,
                variant: "primary",
                className: "flex-1",
              },
              {
                text: editingMessageId ? "Discard" : "Close",
                disabled: draftActionDisabled || waitingForDraftUploads,
                onClick: () => attachmentSelection.runTransition(handleConfirmClose),
                variant: "secondary",
                className: "flex-1",
              },
            ]}
          />
        )}
        {showAttachmentDeleteDialog && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-30 backdrop-blur-sm">
            <div className="bg-gray-100 p-6 rounded-2xl shadow-lg w-[345px] mx-auto max-h-[80vh] overflow-auto">
              <h2 className="text-xl font-semibold mb-1 text-black">
                Delete Attachment?
              </h2>
              <p className="text-gray-600 mb-6 text-sm">
                Are you sure you want to delete this attachment? This is permanent action!
              </p>
              <div className="flex space-x-3">
                <button
                  disabled={composerBusy || isUpdatingFirebase || isSending}
                  onClick={() => attachmentSelection.runTransition(handleConfirmDeleteAttachment)}
                  className="flex-1 bg-[#4E802A] text-white py-3 px-4 rounded-2xl"
                >
                  Continue
                </button>
                <button
                  onClick={() => {
                    setAttachmentToDelete(null);
                    setShowAttachmentDeleteDialog(false);
                  }}
                  className="flex-1 bg-gray-200 text-[#4E802A] py-3 px-4 rounded-2xl"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
        {showReportPopup && (
          <ReportPopup
            setShowPopup={setShowReportPopup}
            setShowConfirmReportPopup={setShowConfirmReportPopup}
            sender={reportSender}
            messageSummary={reportMessageSummary}
          />
        )}

        {showConfirmReportPopup && (
          <ConfirmReportPopup setShowPopup={setShowConfirmReportPopup} />
        )}

        {draftAttachmentViewer && (
          <AttachmentViewer
            attachment={draftAttachmentViewer}
            isOpen={isDraftAttachmentViewerOpen}
            onClose={closeDraftAttachmentViewer}
          />
        )}
      </PageContainer>
    </PageBackground>
  );
}
