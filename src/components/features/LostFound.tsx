import React, { useEffect, useState } from 'react';
import { collection, query, orderBy, getDocs, addDoc, updateDoc, doc } from 'firebase/firestore';
import { db, ensureKioskAuth } from '../../lib/firebase';
import {
  PackageSearch, Plus, MapPin, Tag, Clock,
  CheckCircle2, ImagePlus, Loader2, HandshakeIcon, X, User, Hash, Phone, ShieldCheck,
  ShieldAlert, Sparkles, Smartphone
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { moderateLostFoundReport } from '../../lib/moderation';
import { compressImage } from '../../lib/kioskUpload';
import PhoneUploadModal from './lostFound/PhoneUploadModal';
import LostFoundItemImage from './lostFound/LostFoundItemImage';

// ─── Types ───────────────────────────────────────────────────────────────────
interface LostFoundItem {
  id: string;
  itemName: string;
  location: string;
  description: string;
  type: 'lost' | 'found';
  imageUrl?: string | null;
  status: string;
  isAiVerified?: boolean;
  createdAt?: { seconds: number } | null;
}

interface ClaimForm {
  fullName: string;
  studentId: string;
  contactNumber: string;
  proofDescription: string;
}

// ─── Component ───────────────────────────────────────────────────────────────
export default function LostFound() {
  const [items, setItems] = useState<LostFoundItem[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);

  // Report form state
  const [type, setType] = useState<'lost' | 'found'>('lost');
  const [itemName, setItemName] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageSource, setImageSource] = useState<'device' | 'phone' | null>(null);
  const [showPhoneUpload, setShowPhoneUpload] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [isAiChecking, setIsAiChecking] = useState(false);
  const [moderationReason, setModerationReason] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  // Claim modal state
  const [claimItemId, setClaimItemId] = useState<string | null>(null);
  const [claimItemName, setClaimItemName] = useState('');
  const [claimForm, setClaimForm] = useState<ClaimForm>({
    fullName: '',
    studentId: '',
    contactNumber: '',
    proofDescription: '',
  });
  const [claiming, setClaiming] = useState(false);
  const [claimSuccess, setClaimSuccess] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  // ── Fetch ──────────────────────────────────────────────────────────────────
  const fetchItems = async () => {
    const q = query(collection(db, 'lostAndFound'), orderBy('createdAt', 'desc'));
    const snap = await getDocs(q);
    setItems(
      snap.docs
        .map(d => ({ id: d.id, ...d.data() } as LostFoundItem))
        // Released items have been handed over at the Innovation Hub — hide them
        .filter(item => item.status !== 'released' && item.status !== 'claimed')
    );
    setLoading(false);
  };

  useEffect(() => { fetchItems(); }, []);

  // ── Report Submit with AI Moderation ──────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setModerationReason(null);
    setSubmitSuccess(false);
    setIsAiChecking(true);

    try {
      let base64Data: string | undefined;
      let mimeType: string | undefined;
      if (imagePreview) {
        base64Data = imagePreview.split(',')[1];
        mimeType = imagePreview.split(';')[0].split(':')[1];
      }

      if (!base64Data) {
        setSubmitError("A clear photo of the item is required for AI verification.");
        setIsAiChecking(false);
        return;
      }

      // 1. AI Safety & Auto-Moderation Guardrail
      const modResult = await moderateLostFoundReport({
        itemName,
        location,
        description,
        type,
        imageBase64: base64Data,
        mimeType: mimeType
      });

      if (!modResult.passed) {
        setModerationReason(modResult.reason || 'This report does not meet campus lost & found guidelines.');
        setIsAiChecking(false);
        return;
      }

      setIsAiChecking(false);
      setUploading(true);

      // 2. Image upload — non-blocking: if it fails we fall back to compressed data URL
      let imageUrl: string | null = null;
      if (imagePreview) {
        try {
          const uploadBase64 = imagePreview.split(',')[1];
          if (uploadBase64) {
            const response = await fetch('/api/uploadImage', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ imageBase64: uploadBase64 }),
            });
            const data = await response.json().catch(() => ({}));
            if (response.ok && data?.url) {
              imageUrl = data.url;
            } else {
              console.warn('Image upload failed, using compressed inline preview:', data);
              if (imagePreview.length <= 750_000) {
                imageUrl = imagePreview;
              }
            }
          }
        } catch (imgErr) {
          console.warn('Image upload error, using compressed inline preview:', imgErr);
          if (imagePreview.length <= 750_000) {
            imageUrl = imagePreview;
          }
        }
      }

      // 3. Save report with AI-Verified flag (ensure kiosk auth session is active)
      await ensureKioskAuth();
      await addDoc(collection(db, 'lostAndFound'), {
        itemName,
        location,
        description,
        type,
        imageUrl,
        status: 'active',
        isAiVerified: true,
        createdAt: new Date(),
      });

      // Success — clear & close form
      setSubmitSuccess(true);
      setItemName(''); setLocation(''); setDescription('');
      setImageFile(null); setImagePreview(null); setImageSource(null);
      fetchItems();
      setTimeout(() => {
        setShowForm(false);
        setSubmitSuccess(false);
      }, 1500);
    } catch (err: any) {
      console.error('Lost/Found submit error:', err);
      setSubmitError(err?.message || 'Failed to submit report. Please try again.');
    } finally {
      setIsAiChecking(false);
      setUploading(false);
    }
  };

  // ── Open Claim Modal ───────────────────────────────────────────────────────
  const openClaimModal = (item: LostFoundItem) => {
    if (item.status === 'claim_pending') return;
    setClaimItemId(item.id);
    setClaimItemName(item.itemName);
    setClaimSuccess(false);
    setClaimError(null);
    setClaimForm({ fullName: '', studentId: '', contactNumber: '', proofDescription: '' });
  };

  const closeClaimModal = () => {
    setClaimItemId(null);
    setClaimItemName('');
    setClaimSuccess(false);
    setClaimError(null);
  };

  // ── Claim Submit ───────────────────────────────────────────────────────────
  // The claim is saved as "pending". The item stays on the board as
  // "Claim Pending" until an admin confirms and releases it from the Admin Panel.
  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimItemId) return;
    setClaiming(true);
    setClaimError(null);
    try {
      await ensureKioskAuth();

      const item = items.find(i => i.id === claimItemId);
      const claimRef = await addDoc(collection(db, 'lostAndFoundClaims'), {
        itemId: claimItemId,
        itemName: claimItemName,
        itemType: item?.type || 'found',
        itemLocation: item?.location || '',
        // Copy hosted URLs or compressed inline data URLs that safely fit within a Firestore doc
        itemImageUrl:
          item?.imageUrl &&
          (item.imageUrl.startsWith('http') ||
            (item.imageUrl.startsWith('data:') && item.imageUrl.length <= 750_000))
            ? item.imageUrl
            : null,
        claimantName: claimForm.fullName.trim(),
        studentId: claimForm.studentId.trim(),
        contactNumber: claimForm.contactNumber.trim(),
        proofDescription: claimForm.proofDescription.trim(),
        status: 'pending',
        claimedAt: new Date(),
      });

      // Mark the item as awaiting admin release so nobody else can claim it
      await updateDoc(doc(db, 'lostAndFound', claimItemId), {
        status: 'claim_pending',
        claimId: claimRef.id,
      });

      setClaimSuccess(true);
      setItems(prev =>
        prev.map(i => (i.id === claimItemId ? { ...i, status: 'claim_pending' } : i))
      );
    } catch (err: any) {
      console.error('Claim error:', err);
      setClaimError(err?.message || 'Failed to submit your claim. Please try again.');
    } finally {
      setClaiming(false);
    }
  };

  // ─── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="space-y-12">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-8">
        <div>
          <h2 className="text-4xl font-black text-slate-800 tracking-tight">Lost &amp; Found Center</h2>
          <p className="text-slate-500 text-lg font-medium mt-1">Help return missing items to their owners.</p>
        </div>
        <button
          onClick={() => setShowForm(!showForm)}
          className="px-8 py-5 bg-amber-500 hover:bg-amber-600 text-white rounded-[2rem] shadow-xl shadow-amber-100 flex items-center gap-3 font-black text-lg transition-all active:scale-95"
        >
          {showForm ? 'Cancel Report' : <><Plus className="w-6 h-6" /> Report Item</>}
        </button>
      </div>

      <AnimatePresence>
        {/* ── Phone Upload (QR) Modal ──────────────────────────────────────── */}
        {showPhoneUpload && (
          <PhoneUploadModal
            onClose={() => setShowPhoneUpload(false)}
            onImageReceived={(dataUrl) => {
              setImagePreview(dataUrl);
              setImageFile(null);
              setImageSource('phone');
              setSubmitError(null);
            }}
          />
        )}

        {/* ── Claim Modal ──────────────────────────────────────────────────── */}
        {claimItemId && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeClaimModal}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-xl"
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 40 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 40 }}
              className="relative bg-white rounded-[3rem] p-10 max-w-lg w-full shadow-2xl border border-slate-100"
            >
              {/* Close Button */}
              <button
                type="button"
                onClick={closeClaimModal}
                className="absolute top-6 right-6 w-10 h-10 flex items-center justify-center rounded-full bg-slate-100 hover:bg-slate-200 transition-colors"
              >
                <X className="w-5 h-5 text-slate-500" />
              </button>

              {claimSuccess ? (
                /* ── Success State ─────────────────────────────────────── */
                <motion.div
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  className="text-center py-8 space-y-6"
                >
                  <div className="w-24 h-24 bg-emerald-500/10 rounded-full flex items-center justify-center mx-auto">
                    <ShieldCheck className="w-12 h-12 text-emerald-600" />
                  </div>
                  <div>
                    <h3 className="text-3xl font-black text-slate-800 tracking-tight">Claim Submitted!</h3>
                    <p className="text-slate-500 font-medium mt-3 leading-relaxed">
                      Your claim for <span className="font-black text-slate-700">"{claimItemName}"</span> has been recorded.
                    </p>
                  </div>
                  <div className="flex items-start gap-3 text-left p-5 rounded-3xl bg-amber-50 border-2 border-amber-200">
                    <MapPin className="w-6 h-6 text-amber-600 flex-shrink-0 mt-0.5" />
                    <div>
                      <p className="font-black text-amber-900 text-base leading-snug">
                        Please proceed to the Innovation Hub to claim the item in the Admin Office.
                      </p>
                      <p className="text-amber-700 text-xs font-bold mt-1.5 leading-relaxed">
                        Bring your school ID. The admin will confirm your claim and release the item to you.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closeClaimModal}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-black py-4 rounded-2xl transition-all uppercase tracking-widest active:scale-95"
                  >
                    Done
                  </button>
                </motion.div>
              ) : (
                /* ── Claim Form ────────────────────────────────────────── */
                <>
                  <div className="mb-8">
                    <div className="flex items-center gap-3 mb-2">
                      <div className="w-10 h-10 bg-amber-500/10 rounded-xl flex items-center justify-center">
                        <HandshakeIcon className="w-5 h-5 text-amber-600" />
                      </div>
                      <h3 className="text-2xl font-black text-slate-800 tracking-tight">Claim Item</h3>
                    </div>
                    <p className="text-slate-500 font-medium text-sm leading-relaxed">
                      You are claiming: <span className="font-black text-slate-700">"{claimItemName}"</span>.
                      Please provide your details to complete the claim.
                    </p>
                  </div>

                  <form onSubmit={handleClaim} className="space-y-5">
                    {/* Full Name */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                        <User className="w-3 h-3" /> Full Name
                      </label>
                      <input
                        required
                        value={claimForm.fullName}
                        onChange={e => setClaimForm(f => ({ ...f, fullName: e.target.value }))}
                        placeholder="e.g. Juan dela Cruz"
                        className="w-full px-5 py-3.5 bg-slate-50 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold text-slate-800 text-sm"
                      />
                    </div>

                    {/* Student ID */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                        <Hash className="w-3 h-3" /> Student ID Number
                      </label>
                      <input
                        required
                        value={claimForm.studentId}
                        onChange={e => setClaimForm(f => ({ ...f, studentId: e.target.value }))}
                        placeholder="e.g. 2024-00001"
                        className="w-full px-5 py-3.5 bg-slate-50 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold text-slate-800 text-sm"
                      />
                    </div>

                    {/* Contact Number */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                        <Phone className="w-3 h-3" /> Contact Number
                      </label>
                      <input
                        required
                        value={claimForm.contactNumber}
                        onChange={e => setClaimForm(f => ({ ...f, contactNumber: e.target.value }))}
                        placeholder="e.g. 09XXXXXXXXX"
                        className="w-full px-5 py-3.5 bg-slate-50 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold text-slate-800 text-sm"
                      />
                    </div>

                    {/* Proof / Description */}
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                        <ShieldCheck className="w-3 h-3" /> How can you prove ownership? <span className="normal-case font-medium">(optional)</span>
                      </label>
                      <textarea
                        value={claimForm.proofDescription}
                        onChange={e => setClaimForm(f => ({ ...f, proofDescription: e.target.value }))}
                        placeholder="Describe a unique feature, contents, or markings that prove this is yours…"
                        className="w-full px-5 py-3.5 bg-slate-50 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold text-slate-800 text-sm h-24 resize-none"
                      />
                    </div>

                    {claimError && (
                      <div className="flex items-start gap-2 p-4 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-sm font-bold">
                        <X className="w-4 h-4 flex-shrink-0 mt-0.5" />
                        {claimError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={claiming}
                      className="w-full bg-amber-500 disabled:opacity-50 hover:bg-amber-600 text-white font-black py-4 rounded-2xl shadow-lg shadow-amber-100 transition-all text-base uppercase tracking-widest flex justify-center items-center gap-2 active:scale-95"
                    >
                      {claiming
                        ? <><Loader2 className="w-5 h-5 animate-spin" /> Submitting Claim…</>
                        : <><CheckCircle2 className="w-5 h-5" /> Submit Claim</>
                      }
                    </button>
                  </form>
                </>
              )}
            </motion.div>
          </div>
        )}

        {/* ── Report Form ──────────────────────────────────────────────────── */}
        {showForm && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="bg-white p-10 rounded-[3rem] border-2 border-amber-500 shadow-2xl">
              <form onSubmit={handleSubmit} className="space-y-8">
                {/* Type toggle */}
                <div className="flex gap-4">
                  <button
                    type="button"
                    onClick={() => setType('lost')}
                    className={`flex-1 py-4 rounded-xl font-bold uppercase tracking-widest text-sm transition-all border-2 ${type === 'lost' ? 'bg-red-500 border-red-500 text-white' : 'bg-slate-50 border-slate-100 text-slate-400'}`}
                  >
                    I Lost Something
                  </button>
                  <button
                    type="button"
                    onClick={() => setType('found')}
                    className={`flex-1 py-4 rounded-xl font-bold uppercase tracking-widest text-sm transition-all border-2 ${type === 'found' ? 'bg-emerald-500 border-emerald-500 text-white' : 'bg-slate-50 border-slate-100 text-slate-400'}`}
                  >
                    I Found Something
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest ml-1">Item Name</label>
                    <input
                      required
                      value={itemName}
                      onChange={e => setItemName(e.target.value)}
                      placeholder="e.g. Blue Hydroflask, ID Card"
                      className="w-full px-6 py-4 bg-slate-50 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold text-slate-800"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-400 uppercase tracking-widest ml-1">Location</label>
                    <input
                      required
                      value={location}
                      onChange={e => setLocation(e.target.value)}
                      placeholder="e.g. Library 3rd Floor"
                      className="w-full px-6 py-4 bg-slate-50 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold text-slate-800"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-black text-slate-400 uppercase tracking-widest ml-1">Description</label>
                  <textarea
                    required
                    value={description}
                    onChange={e => setDescription(e.target.value)}
                    placeholder="Details to help identify the item..."
                    className="w-full px-6 py-4 bg-slate-50 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold text-slate-800 h-32 resize-none"
                  />
                </div>

                {/* Photo upload */}
                <div className="space-y-2">
                  <label className="text-xs font-black text-slate-400 uppercase tracking-widest ml-1">
                    Photo <span className="text-red-500">* (Required)</span>
                  </label>
                  <div className="relative">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const file = e.target.files?.[0] || null;
                        setImageFile(file);
                        setImageSource(file ? 'device' : null);
                        if (!file) {
                          setImagePreview(null);
                          return;
                        }
                        try {
                          const compressed = await compressImage(file);
                          setImagePreview(compressed);
                        } catch {
                          const reader = new FileReader();
                          reader.onloadend = () => setImagePreview(reader.result as string);
                          reader.readAsDataURL(file);
                        }
                      }}
                      className="hidden"
                      id="image-upload"
                    />
                    <div className="space-y-4">
                      {imagePreview && (
                        <div className="w-full h-64 rounded-3xl overflow-hidden border-4 border-amber-500 shadow-lg bg-slate-100">
                          <img src={imagePreview} className="w-full h-full object-cover" alt="Preview" />
                        </div>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <button
                          type="button"
                          onClick={() => setShowPhoneUpload(true)}
                          className="flex items-center justify-center gap-3 w-full px-6 py-5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white rounded-2xl font-black shadow-lg shadow-amber-200 transition-all active:scale-95"
                        >
                          <Smartphone className="w-5 h-5" />
                          <span>{imagePreview ? 'Replace via Phone (Scan QR)' : 'Upload from Phone (Scan QR)'}</span>
                        </button>
                        <label
                          htmlFor="image-upload"
                          className="flex items-center justify-center gap-3 w-full px-6 py-5 bg-slate-50 hover:bg-slate-100 rounded-2xl cursor-pointer transition-colors border-2 border-dashed border-slate-200 hover:border-amber-500 text-slate-500 font-bold"
                        >
                          <ImagePlus className="w-5 h-5 text-amber-500" />
                          <span>Choose from this device</span>
                        </label>
                      </div>
                      {imagePreview && (
                        <div className="flex items-center justify-between gap-3 px-5 py-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-700">
                          <span className="flex items-center gap-2 font-bold text-sm truncate">
                            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                            {imageSource === 'phone'
                              ? 'Photo received from your phone'
                              : imageFile?.name || 'Photo selected'}
                          </span>
                          <button
                            type="button"
                            onClick={() => { setImageFile(null); setImagePreview(null); setImageSource(null); }}
                            className="text-red-500 text-sm font-bold hover:underline flex-shrink-0"
                          >
                            Remove
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* OWL AI Safety Guardrail Warning Banner */}
                {moderationReason && (
                  <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="p-5 bg-amber-50 border-2 border-amber-300 rounded-3xl text-amber-900 flex items-start gap-4 shadow-sm"
                  >
                    <div className="w-10 h-10 rounded-2xl bg-amber-200/80 flex items-center justify-center flex-shrink-0 mt-0.5">
                      <ShieldAlert className="w-5 h-5 text-amber-800" />
                    </div>
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-widest bg-amber-200 text-amber-900 px-2.5 py-0.5 rounded-full inline-block">
                        OWL AI Safety Guardrail
                      </span>
                      <p className="font-bold text-sm mt-1.5 leading-snug">
                        {moderationReason}
                      </p>
                      <p className="text-xs text-amber-700/80 font-medium mt-1">
                        Please ensure your report describes a genuine physical item and avoid jokes, profanity, or spam.
                      </p>
                    </div>
                  </motion.div>
                )}

                {/* Error banner */}
                {submitError && !moderationReason && (
                  <div className="flex items-start gap-3 p-4 bg-red-50 border border-red-200 rounded-2xl text-red-700">
                    <X className="w-5 h-5 mt-0.5 flex-shrink-0" />
                    <p className="font-bold text-sm">{submitError}</p>
                  </div>
                )}

                {/* Success banner */}
                {submitSuccess && (
                  <div className="flex items-center gap-3 p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-700">
                    <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
                    <p className="font-bold text-sm">Report submitted! Closing form…</p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={uploading || isAiChecking || submitSuccess}
                  className="w-full py-5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-black text-lg rounded-2xl shadow-xl shadow-amber-200 active:scale-95 transition-all flex items-center justify-center gap-3 disabled:opacity-60"
                >
                  {isAiChecking ? (
                    <>
                      <Sparkles className="w-6 h-6 animate-spin text-amber-200" />
                      OWL AI Verifying Item…
                    </>
                  ) : uploading ? (
                    <>
                      <Loader2 className="w-6 h-6 animate-spin" />
                      Publishing Report…
                    </>
                  ) : submitSuccess ? (
                    <>
                      <CheckCircle2 className="w-6 h-6" />
                      Report Published!
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-5 h-5" />
                      Verify &amp; Submit Report
                    </>
                  )}
                </button>
              </form>

            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Item Cards ──────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-8">
        {items.map((item, idx) => (
          <motion.div
            key={item.id}
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: idx * 0.05 }}
            whileHover={{ y: -8, transition: { duration: 0.2 } }}
            className="bg-white p-10 rounded-[3.5rem] border border-slate-100 shadow-xl shadow-slate-200/30 flex flex-col gap-6 relative group transition-all"
          >
            <div className="flex justify-between items-start">
              <div className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest ${item.type === 'lost' ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'}`}>
                {item.type}
              </div>
              <div className="flex items-center gap-2">
                {item.isAiVerified !== false && (
                  <span className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider bg-blue-50 text-blue-700 px-3 py-1.5 rounded-full border border-blue-200">
                    <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
                    AI Verified
                  </span>
                )}
                <div className="text-slate-300">
                  <Clock className="w-5 h-5" />
                </div>
              </div>
            </div>

            <div>
              <h4 className="text-2xl font-black text-slate-800 mb-2 leading-tight">{item.itemName}</h4>
              <p className="text-slate-500 font-medium leading-relaxed line-clamp-2">{item.description}</p>
            </div>

            {item.imageUrl && (
              <div className="w-full h-64 rounded-3xl overflow-hidden mt-4 shadow-inner border border-slate-200 bg-slate-100">
                <LostFoundItemImage
                  src={item.imageUrl}
                  alt={item.itemName}
                  className="w-full h-full object-cover"
                  loading="lazy"
                />
              </div>
            )}

            <div className="space-y-3 pt-6 border-t border-slate-50">
              <div className="flex items-center gap-3 text-slate-700 font-bold text-sm">
                <MapPin className="w-4 h-4 text-amber-500" />
                {item.location}
              </div>
              <div className="flex items-center gap-3 text-slate-400 font-bold text-xs uppercase tracking-tight">
                <Tag className="w-3.5 h-3.5" />
                ID: {item.id.slice(0, 8)}
              </div>
            </div>

            <div className="flex items-center justify-between mt-2 pt-4 border-t border-slate-50">
              <div className="flex items-center gap-3 text-[10px] font-black uppercase tracking-widest text-slate-400">
                Posted {item.createdAt?.seconds
                  ? new Date(item.createdAt.seconds * 1000).toLocaleDateString()
                  : new Date().toLocaleDateString()}
              </div>
              {item.status === 'claim_pending' ? (
                <span className="flex items-center gap-2 text-[11px] font-black text-slate-500 uppercase tracking-widest px-5 py-3 bg-slate-100 rounded-2xl">
                  <Clock className="w-4 h-4" /> Claim Pending
                </span>
              ) : (
                <button
                  onClick={() => openClaimModal(item)}
                  className="flex items-center gap-2 text-[11px] font-black text-amber-600 hover:text-white hover:bg-amber-500 uppercase tracking-widest transition-all px-5 py-3 bg-amber-50 rounded-2xl active:scale-95"
                >
                  <HandshakeIcon className="w-4 h-4" /> Claim Item
                </button>
              )}
            </div>
          </motion.div>
        ))}

        {items.length === 0 && !loading && (
          <div className="col-span-full py-40 text-center text-slate-200">
            <PackageSearch className="w-32 h-32 mx-auto mb-6 opacity-5" />
            <p className="text-3xl font-black italic">No items reported yet.</p>
          </div>
        )}
      </div>
    </div>
  );
}
