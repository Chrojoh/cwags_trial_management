// Complete replacement for src/app/entries/[trialId]/page.tsx
"use client";

import React, { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { logEntrySubmittedOrModified } from "@/lib/journalLogger";
import { formatCwagsNumber } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { getClassOrder } from "@/lib/cwagsClassNames";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dog,
  User,
  Search,
  Clock,
  AlertCircle,
  CheckCircle,
  Lock,
  Award,
  Users,
  Calendar,
  Loader2,
  Shield,
  FileText,
  Edit,
} from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { simpleTrialOperations } from "@/lib/trialOperationsSimple";
import { getSupabaseBrowser } from "@/lib/supabaseBrowser";
import {
  isBillableSelection,
  NON_ACTIVE_SELECTION_STATUSES_FILTER,
} from "@/lib/selectionStatus";
import { formatEntryCountdown } from "@/lib/entryWindow";
import { formatTrialDateTime } from "@/lib/timezone";
import { formatRoundLabel } from "@/lib/roundLabels";

// ============================================
// INTERFACES
// ============================================
interface Trial {
  id: string;
  trial_name: string;
  club_name: string;
  location: string;
  start_date: string;
  end_date: string;
  entry_status?: "draft" | "open" | "closed";
  trial_secretary: string;
  secretary_email: string;
  waiver_text: string;
  entries_open: boolean;
  entry_open_at?: string | null;
  entry_timezone?: string | null;
}

interface SeminarOffer {
  title: string;
  description?: string | null;
  required_regular_runs: number;
  trial_discount: number;
  is_open: boolean;
  handler_fee?: number | null;
  audit_fee?: number | null;
  handler_spots_remaining?: number | null;
  audit_spots_remaining?: number | null;
  class_bundle_enabled?: boolean;
  class_bundle_qualification_mode?: "all_eligible_rounds" | "minimum_runs";
  class_bundle_required_runs?: number;
  class_bundle_remaining_percent?: number;
}

interface PublicPricingDeal {
  id: string;
  name: string;
  applies_to: "handler" | "dog";
  reward_type: "amount" | "percent";
  reward_value: number;
  qualification_type: "regular_runs" | "class_runs" | "day_runs" | "trial_runs" | "league_runs" | "early_entry" | "seminar";
  required_count?: number | null;
  class_ids?: string[] | null;
  day_numbers?: number[] | null;
  deadline_at?: string | null;
  count_feo: boolean;
  allow_stacking: boolean;
  priority: number;
}

interface ConfirmedPricing {
  variableDiscount: number;
  seminarFee: number;
  seminarDiscount: number;
  amountPaid: number;
  paymentStatus: string;
  appliedDeals: Array<{ id?: string; name?: string; discount?: number }>;
}

interface TrialRound {
  id: string;
  round_number: number;
  judge_name: string;
  trial_class_id: string;
  feo_available: boolean;
  max_entries?: number | null;
  occupied_entries?: number;
  is_full?: boolean;
  trial_classes?: {
    class_name: string;
    class_level: string;
    class_type: string;
    games_subclass?: string;
    entry_fee: number;
    feo_price?: number;
    feo_available?: boolean;
    trial_days?: {
      day_number: number;
      trial_date: string;
    };
  };
}

interface EntryFormData {
  handler_name: string;
  handler_email: string;
  handler_phone: string;
  emergency_contact: string;
  cwags_number: string;
  dog_call_name: string;
  dog_breed: string;
  dog_sex: string;
  dog_dob: string;
  is_junior_handler: boolean;
  selected_rounds: string[];
  feo_selections: string[];
  division_selections: Record<string, string>;
  waiver_accepted: boolean;
  jump_height_selections: Record<string, string>;
  close_to_titles: string; // ← ADD THIS
  volunteer_preferences: Record<string, VolunteerDayPreferences>; // ← ADD THIS
  seminar_requested: boolean;
  seminar_seat_type: 'handler' | 'audit';
}

// ← ADD THIS NEW INTERFACE
interface VolunteerDayPreferences {
  Timer: boolean;
  Clean_box_setter: boolean;
  Gate_person: boolean;
  Shoe_runner: boolean;
}

interface RegistryLookupVerification {
  cwags_number: string;
  status: "existing" | "new";
  handler_name?: string;
  dog_call_name?: string;
}

// ============================================
// HELPER FUNCTIONS (outside component)
// ============================================
const requiresDivision = (className: string | undefined): boolean => {
  if (!className) return false;
  const lowerName = className.toLowerCase();

  // Check if it's Obedience
  if (lowerName.includes("obedience")) return true;

  // Check if it's Rally
  const rallyClasses = ["starter", "advanced", "pro", "arf", "zoom"];
  return rallyClasses.some((rally) => lowerName.includes(rally));
};

const requiresJumpHeight = (
  classType: string | undefined,
  className: string | undefined,
  classLevel?: string,
): boolean => {
  const type = (classType || "").toLowerCase();
  if (!["rally", "obedience", "games"].includes(type)) return false;
  if (type !== "obedience") return true;

  const levelMatch = `${className || ""} ${classLevel || ""}`.match(/(?:obedience|level)?\s*([1-5])\b/i);
  return Number(levelMatch?.[1] || 1) !== 1;
};

const cleanCwagsNumber = (input: string): string => {
  if (!input.trim())
    throw new Error("Please enter a C-WAGS registration number");
  return formatCwagsNumber(input);
};

const normalizeIdentityValue = (value: string | null | undefined): string =>
  (value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();

const formatDayDate = (dateString: string) => {
  const parts = dateString.split("-");
  const date = new Date(
    parseInt(parts[0]),
    parseInt(parts[1]) - 1,
    parseInt(parts[2]),
    12,
    0,
    0, // Set to noon to avoid timezone issues
  );

  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
};

// ============================================
// MAIN COMPONENT
// ============================================
export default function PublicEntryForm() {
  const params = useParams();
  const router = useRouter();
  const trialId = params.trialId as string;
  const [trialDays, setTrialDays] = useState<
    Array<{ id: string; day_number: number; trial_date: string }>
  >([]);
  const [selectedDayTab, setSelectedDayTab] = useState<string>("1");
  const [trial, setTrial] = useState<Trial | null>(null);
  const [trialRounds, setTrialRounds] = useState<TrialRound[]>([]);
  const [seminar, setSeminar] = useState<SeminarOffer | null>(null);
  const [pricingDeals, setPricingDeals] = useState<PublicPricingDeal[]>([]);
  const [dayAcceptingStatus, setDayAcceptingStatus] = useState<
    Record<number, boolean>
  >({}); // ✅ ADD THIS LINE
  const [loading, setLoading] = useState(true);
  const [volunteerOpen, setVolunteerOpen] = useState(false);
  const [verifyDialog, setVerifyDialog] = useState<{
    handler_name: string;
    dog_call_name: string;
    pendingData: any;
  } | null>(null);
  const supabase = getSupabaseBrowser();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [waitlistNotice, setWaitlistNotice] = useState<string | null>(null);
  const [acceptedNotice, setAcceptedNotice] = useState<string | null>(null);
  const [waitlistedRoundIds, setWaitlistedRoundIds] = useState<Set<string>>(new Set());

  const [formData, setFormData] = useState<EntryFormData>({
    handler_name: "",
    handler_email: "",
    handler_phone: "",
    emergency_contact: "",
    cwags_number: "",
    dog_call_name: "",
    dog_breed: "",
    dog_sex: "",
    dog_dob: "",
    is_junior_handler: false,
    selected_rounds: [],
    feo_selections: [],
    division_selections: {},
    waiver_accepted: false,
    jump_height_selections: {},
    close_to_titles: "", // ← ADD THIS
    volunteer_preferences: {}, // ← ADD THIS
    seminar_requested: false,
    seminar_seat_type: 'handler',
  });

  const [registryLoading, setRegistryLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [existingEntry, setExistingEntry] = useState<any>(null);
  const [scoredRoundIds, setScoredRoundIds] = useState<Set<string>>(new Set());
  const [cwagsInputValue, setCwagsInputValue] = useState("");
  const [lookupEmail, setLookupEmail] = useState("");
  const [registrationPending, setRegistrationPending] = useState(false);
  const [pendingEditOnly, setPendingEditOnly] = useState(false);
  const [staffEditAuthorized, setStaffEditAuthorized] = useState(false);
  const [pendingLookupPhone, setPendingLookupPhone] = useState("");
  const [pendingLookupDog, setPendingLookupDog] = useState("");
  const [receivedCwagsNumber, setReceivedCwagsNumber] = useState("");
  const [assigningOfficialNumber, setAssigningOfficialNumber] = useState(false);
  const [officialNumberNotice, setOfficialNumberNotice] = useState<string | null>(null);
  const [editModeLoading, setEditModeLoading] = useState(false);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [confirmationData, setConfirmationData] = useState<{
    originalSelections: number;
    currentSelections: number;
  } | null>(null);
  const [originalFormData, setOriginalFormData] =
    useState<EntryFormData | null>(null);
  const [registryVerification, setRegistryVerification] =
    useState<RegistryLookupVerification | null>(null);
  // The entry API is the pricing authority: it can apply handler-level deals
  // across multiple dogs, which cannot be reconstructed from this form alone.
  const [confirmedTotalFee, setConfirmedTotalFee] = useState<number | null>(null);
  const [confirmedPricing, setConfirmedPricing] = useState<ConfirmedPricing | null>(null);
  const [countdownNow, setCountdownNow] = useState(() => Date.now());

  useEffect(() => {
    if (trial?.entry_status !== "draft" || !trial.entry_open_at) return;
    const openingTime = new Date(trial.entry_open_at).getTime();
    const timer = window.setInterval(() => {
      const current = Date.now();
      setCountdownNow(current);
      if (current >= openingTime) {
        window.clearInterval(timer);
        void loadTrialData();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [trial?.entry_status, trial?.entry_open_at]);

  // ============================================
  // LOAD TRIAL DATA
  // ============================================
  const loadTrialData = async () => {
    try {
      setLoading(true);
      setError(null);

      const staffEditRequested = new URLSearchParams(window.location.search).get("edit") === "true";
      const headers: HeadersInit = {};
      if (staffEditRequested) {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
      }
      const response = await fetch(
        `/api/public/trials/${trialId}${staffEditRequested ? "?staffEdit=true" : ""}`,
        { headers },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to load trial information");

      setTrial(result.trial);
      setSeminar(result.seminar || null);
      setPricingDeals(result.pricing_deals || []);
      setStaffEditAuthorized(result.staff_edit_authorized === true);
      const rounds = result.rounds || [];
      setTrialRounds(rounds);

      // Extract unique trial days from rounds
      const uniqueDays = new Map<
        number,
        { id: string; day_number: number; trial_date: string }
      >();
      rounds.forEach((round: any) => {
        const dayData = round.trial_classes?.trial_days;
        if (dayData && dayData.day_number) {
          uniqueDays.set(dayData.day_number, {
            id: dayData.id || `day-${dayData.day_number}`,
            day_number: dayData.day_number,
            trial_date: dayData.trial_date,
          });
        }
      });
      setTrialDays(
        Array.from(uniqueDays.values()).sort(
          (a, b) => a.day_number - b.day_number,
        ),
      );

      // ✅ ADD THIS BLOCK: Build day accepting status
      const dayStatus: Record<number, boolean> = {};
      rounds.forEach((round: any) => {
        const dayNum = round.trial_classes?.trial_days?.day_number;
        const accepting =
          round.trial_classes?.trial_days?.is_accepting_entries ?? true;
        if (dayNum) {
          dayStatus[dayNum] = accepting;
        }
      });
      setDayAcceptingStatus(dayStatus);
      const firstAcceptingDay = Object.entries(dayStatus).find(([, accepting]) => accepting)?.[0];
      if (firstAcceptingDay) setSelectedDayTab(firstAcceptingDay);
      console.log("Day accepting status:", dayStatus);
    } catch (err) {
      console.error("Error loading trial data:", err);
      setError(
        err instanceof Error ? err.message : "Failed to load trial information",
      );
    } finally {
      setLoading(false);
    }
  };

  // ============================================
  // C-WAGS LOOKUP
  // ============================================
  const handleCwagsSubmit = async () => {
    if (!cwagsInputValue.trim()) {
      setError("Please enter a C-WAGS registration number");
      return;
    }
    if (!lookupEmail.trim()) {
      setError("Please enter the email address for this entry");
      return;
    }

    try {
      // Clean and format the number
      const cleanedNumber = cleanCwagsNumber(cwagsInputValue);

      // Update the input field with formatted number
      setCwagsInputValue(cleanedNumber);

      // Update form data with cleaned number
      setFormData((prev) => ({ ...prev, cwags_number: cleanedNumber }));

      // Perform the lookup
      await handleCwagsLookup(cleanedNumber);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Invalid C-WAGS number format";
      setError(message);
      setLookupError(message);
    }
  };

  const handleCwagsLookup = async (cwagsNumber: string) => {
    if (!cwagsNumber || cwagsNumber.length < 8) return;

    setRegistryLoading(true);
    setEditModeLoading(true);
    setRegistryVerification(null);
    setError(null);
    setLookupError(null);

    try {
      console.log("Starting C-WAGS lookup for:", cwagsNumber);

      const lookupResponse = await fetch(
        `/api/public/trials/${trialId}/entries?cwags=${encodeURIComponent(cwagsNumber)}&email=${encodeURIComponent(lookupEmail.trim())}`,
      );
      const lookupResult: { entries?: any[]; selections?: any[]; registry?: any; error?: string } =
        await lookupResponse.json();
      const existingEntries: any[] = lookupResult.entries || [];
      const entryError = lookupResponse.ok
        ? null
        : { message: lookupResult.error || "Entry lookup failed" };

      console.log("Direct entry query result:", existingEntries, entryError);

      if (entryError) {
        throw new Error(
          `Failed to check existing entries: ${entryError.message}`,
        );
      }

      if (existingEntries && existingEntries.length > 0) {
        if (existingEntries.length > 1) {
          console.warn(
            `⚠️ Found ${existingEntries.length} entries for C-WAGS ${cwagsNumber}. This indicates duplicate entries.`,
          );
        }

        const existingEntry = existingEntries[0];
        console.log("Found existing entry:", existingEntry);
        setExistingEntry(existingEntry);

        const authoritativeHandlerName =
          lookupResult.registry?.handler_name
            ? lookupResult.registry.handler_name
            : existingEntry.handler_name || "";
        const authoritativeDogCallName =
          lookupResult.registry?.dog_call_name
            ? lookupResult.registry.dog_call_name
            : existingEntry.dog_call_name || "";

        setRegistryVerification({
          cwags_number: cwagsNumber,
          status: "existing",
          handler_name: authoritativeHandlerName,
          dog_call_name: authoritativeDogCallName,
        });

        const entryIds = existingEntries.map((entry) => entry.id);
        console.log("Loading entry selections for all entry IDs:", entryIds);

        const allEntrySelections = lookupResult.selections || [];
        const selectionsError = null;

        console.log(
          "Entry selections query result:",
          allEntrySelections,
          selectionsError,
        );

        let selectedRoundIds: string[] = [];
        let feoRoundIds: string[] = [];
        let divisionMap: Record<string, string> = {};
        let jumpHeightMap: Record<string, string> = {}; // ✅ ADD THIS LINE

        if (allEntrySelections && allEntrySelections.length > 0) {
          console.log("Processing entry selections:", allEntrySelections);

          const uniqueSelections = new Map();
          allEntrySelections.forEach((selection: any) => {
            const roundId = selection.trial_round_id;
            uniqueSelections.set(roundId, {
              type: selection.entry_type,
              division: selection.division,
              jump_height: selection.jump_height, // ✅ ADD THIS LINE
            });
          });
          setScoredRoundIds(
            new Set(
              allEntrySelections
                .filter((selection: any) => selection.has_score)
                .map((selection: any) => selection.trial_round_id),
            ),
          );

          selectedRoundIds = Array.from(uniqueSelections.keys());
          feoRoundIds = Array.from(uniqueSelections.entries())
            .filter(([, data]) => data.type === "feo")
            .map(([roundId]) => roundId);

          uniqueSelections.forEach((data, roundId) => {
            if (data.division) {
              divisionMap[roundId] = data.division;
            }
            // ✅ ADD THIS BLOCK
            if (data.jump_height) {
              jumpHeightMap[roundId] = data.jump_height;
            }
          });
        }

        console.log("Final selected round IDs:", selectedRoundIds);
        console.log("Final FEO round IDs:", feoRoundIds);
        console.log("Final division map:", divisionMap);
        console.log("Final jump height map:", jumpHeightMap); // ✅ ADD THIS LINE

        const originalData: EntryFormData = {
          handler_name: authoritativeHandlerName,
          handler_email: existingEntry.handler_email || "",
          handler_phone: existingEntry.handler_phone || "",
          emergency_contact: existingEntry.emergency_contact || "",
          cwags_number: cwagsNumber,
          dog_call_name: authoritativeDogCallName,
          dog_breed: existingEntry.dog_breed || "",
          dog_sex: existingEntry.dog_sex || "",
          dog_dob: existingEntry.dog_dob || "",
          is_junior_handler: existingEntry.is_junior_handler || false,
          selected_rounds: selectedRoundIds,
          feo_selections: feoRoundIds,
          division_selections: divisionMap,
          waiver_accepted: true,
          jump_height_selections: jumpHeightMap,
          seminar_requested: false,
          seminar_seat_type: 'handler',
          close_to_titles: existingEntry.close_to_titles || "",
          volunteer_preferences: existingEntry.volunteer_preferences || {},
        };

        console.log(
          "Setting form data with existing entry and class selections",
        );
        setOriginalFormData(originalData);
        setFormData(originalData);

        console.log(
          "Form populated with existing entry data and class selections",
        );
      } else {
        console.log("No existing entry found, checking C-WAGS registry...");
        setExistingEntry(null);
        setScoredRoundIds(new Set());

        try {
          const registryData = lookupResult.registry;
          if (registryData) {
            console.log("Found C-WAGS registry identity");
            console.log("🧹 Clearing all selections for new entry");

            // ✅ FIXED: Clear ALL selections since this is a new entry for this trial
            setVerifyDialog({
              handler_name: registryData.handler_name || "",
              dog_call_name: registryData.dog_call_name || "",
              pendingData: {
                handler_name: registryData.handler_name || "",
                dog_call_name: registryData.dog_call_name || "",
                handler_email: lookupEmail.trim(),
                handler_phone: "",
                emergency_contact: "",
                dog_breed: "",
                dog_sex: "",
                cwags_number: cwagsNumber,
                selected_rounds: [],
                feo_selections: [],
                division_selections: {},
              },
            });

            // Also clear the original form data
            setOriginalFormData(null);
          } else {
            console.log("No C-WAGS registry data found");
            console.log("🧹 Clearing all selections for completely new dog");

            setRegistryVerification({
              cwags_number: cwagsNumber,
              status: "new",
            });

            // ✅ FIXED: Also clear selections if dog not in registry
            setFormData((prev) => ({
              ...prev,
              cwags_number: cwagsNumber,
              handler_email: lookupEmail.trim(),
              handler_name: "",
              dog_call_name: "",
              // Clear all round selections
              selected_rounds: [],
              feo_selections: [],
              division_selections: {},
            }));

            // Clear original form data
            setOriginalFormData(null);
          }
        } catch (registryError) {
          console.error("Error checking C-WAGS registry:", registryError);
          console.log("🧹 Clearing all selections due to error");
          setRegistryVerification(null);
          setError(
            "The C-WAGS registry lookup failed. Please try Lookup again before submitting.",
          );

          // ✅ FIXED: Clear on error too
          setFormData((prev) => ({
            ...prev,
            cwags_number: cwagsNumber,
            // Clear all round selections
            selected_rounds: [],
            feo_selections: [],
            division_selections: {},
          }));

          // Clear original form data
          setOriginalFormData(null);
        }
      }
    } catch (error) {
      console.error("Error in C-WAGS lookup:", error);
      const message =
        error instanceof Error
          ? error.message
          : "Failed to lookup C-WAGS information";
      setError(message);
      setLookupError(message);
    } finally {
      setRegistryLoading(false);
      setEditModeLoading(false);
    }
  };

  const applyPendingEntryLookup = (result: any) => {
    const entry = result.entries?.[0];
    if (!entry) return false;

    setLookupEmail(entry.handler_email || "");
    setPendingLookupPhone(entry.handler_phone || "");
    setPendingLookupDog(entry.dog_call_name || "");
    setExistingEntry(entry);
    const selections = result.selections || [];
    const selectedRounds = selections.map((selection: any) => selection.trial_round_id);
    const feoRounds = selections.filter((selection: any) => selection.entry_type === "feo").map((selection: any) => selection.trial_round_id);
    const divisions: Record<string, string> = {};
    const jumpHeights: Record<string, string> = {};
    selections.forEach((selection: any) => {
      if (selection.division) divisions[selection.trial_round_id] = selection.division;
      if (selection.jump_height) jumpHeights[selection.trial_round_id] = selection.jump_height;
    });
    setScoredRoundIds(new Set(selections.filter((selection: any) => selection.has_score).map((selection: any) => selection.trial_round_id)));
    setRegistryVerification({ cwags_number: entry.cwags_number, status: "existing", handler_name: entry.handler_name, dog_call_name: entry.dog_call_name });
    const loaded: EntryFormData = {
      handler_name: entry.handler_name || "", handler_email: entry.handler_email || "",
      handler_phone: entry.handler_phone || "", emergency_contact: entry.emergency_contact || "",
      cwags_number: entry.cwags_number, dog_call_name: entry.dog_call_name || "", dog_breed: entry.dog_breed || "",
      dog_sex: entry.dog_sex || "", dog_dob: entry.dog_dob || "", is_junior_handler: entry.is_junior_handler || false,
      selected_rounds: selectedRounds, feo_selections: feoRounds, division_selections: divisions,
      waiver_accepted: true, jump_height_selections: jumpHeights, close_to_titles: entry.close_to_titles || "",
      volunteer_preferences: entry.volunteer_preferences || {},
      seminar_requested: false,
      seminar_seat_type: 'handler',
    };
    setOriginalFormData(loaded);
    setFormData(loaded);
    return true;
  };

  const loadStaffPendingEntry = async (entryId: string) => {
    setRegistryLoading(true);
    setEditModeLoading(true);
    setError(null);
    setLookupError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again to edit this entry.");
      const response = await fetch(
        `/api/public/trials/${trialId}/entries?pending=true&staffEdit=true&entryId=${encodeURIComponent(entryId)}`,
        { headers: { Authorization: `Bearer ${session.access_token}` } },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load the pending entry");
      if (!applyPendingEntryLookup(result)) {
        throw new Error("The selected pending entry was not found.");
      }
    } catch (lookupFailure) {
      const message = lookupFailure instanceof Error ? lookupFailure.message : "Unable to load the pending entry";
      setLookupError(message);
      setError(message);
    } finally {
      setRegistryLoading(false);
      setEditModeLoading(false);
    }
  };

  const handlePendingRegistrationLookup = async () => {
    if (!lookupEmail.trim() || !pendingLookupPhone.trim() || !pendingLookupDog.trim()) {
      setLookupError("Enter your email, phone number, and dog's call name.");
      return;
    }
    setRegistryLoading(true);
    setEditModeLoading(true);
    setError(null);
    setLookupError(null);
    try {
      const headers: HeadersInit = {};
      if (pendingEditOnly) {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
      }
      const response = await fetch(
        `/api/public/trials/${trialId}/entries?pending=true&email=${encodeURIComponent(lookupEmail.trim())}&phone=${encodeURIComponent(pendingLookupPhone.trim())}&dog=${encodeURIComponent(pendingLookupDog.trim())}${pendingEditOnly ? "&staffEdit=true" : ""}`,
        { headers },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Pending entry lookup failed");
      const entry = result.entries?.[0];
      if (!entry) {
        if (pendingEditOnly) {
          throw new Error(
            "No matching pending entry was found. Check the email and phone number used on the original entry.",
          );
        }
        const pendingReference = `PENDING-${crypto.randomUUID()}`;
        setExistingEntry(null);
        setOriginalFormData(null);
        setScoredRoundIds(new Set());
        setRegistryVerification({ cwags_number: pendingReference, status: "new" });
        setFormData((prev) => ({
          ...prev,
          cwags_number: pendingReference,
          handler_email: lookupEmail.trim(),
          handler_phone: pendingLookupPhone.trim(),
          dog_call_name: pendingLookupDog.trim(),
          selected_rounds: [], feo_selections: [], division_selections: {}, jump_height_selections: {},
        }));
        return;
      }
      applyPendingEntryLookup(result);
    } catch (lookupFailure) {
      const message = lookupFailure instanceof Error ? lookupFailure.message : "Unable to look up the entry";
      setLookupError(message);
      setError(message);
    } finally {
      setRegistryLoading(false);
      setEditModeLoading(false);
    }
  };

  const handleAssignOfficialNumber = async () => {
    setAssigningOfficialNumber(true);
    setLookupError(null);
    setError(null);
    setOfficialNumberNotice(null);
    try {
      const officialNumber = cleanCwagsNumber(receivedCwagsNumber);
      const response = await fetch(`/api/public/trials/${trialId}/entries/pending-number`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pending_cwags_number: formData.cwags_number, official_cwags_number: officialNumber, email: lookupEmail, phone: pendingLookupPhone, dog_name: pendingLookupDog }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to save the C-WAGS number");
      setRegistrationPending(false);
      setCwagsInputValue(officialNumber);
      setFormData((prev) => ({ ...prev, cwags_number: officialNumber }));
      setRegistryVerification({ cwags_number: officialNumber, status: "existing", handler_name: formData.handler_name, dog_call_name: formData.dog_call_name });
      setReceivedCwagsNumber("");
      setOfficialNumberNotice(
        `${officialNumber} was saved for ${formData.dog_call_name}. Your existing entry and round selections were kept; you do not need to submit the entry again.`,
      );
      setLookupError(null);
    } catch (assignError) {
      const message = assignError instanceof Error ? assignError.message : "Unable to save the C-WAGS number";
      setLookupError(message); setError(message);
    } finally {
      setAssigningOfficialNumber(false);
    }
  };

  const saveToRegistry = async () => {
    if (registrationPending) return;
    if (
      !formData.cwags_number ||
      !formData.handler_name ||
      !formData.dog_call_name
    ) {
      return;
    }

    try {
      const existingResult =
        await simpleTrialOperations.getCwagsRegistryByNumber(
          formData.cwags_number,
        );

      if (existingResult.success && existingResult.data) {
        // Dog exists - BIDIRECTIONAL SYNC
        const existing = existingResult.data;
        const registryUpdates: any = {};

        console.log("🔄 Starting bidirectional sync...");
        console.log("Registry data:", existing);
        console.log("Entry data:", {
          email: formData.handler_email,
          phone: formData.handler_phone,
          emergency: formData.emergency_contact,
        });

        // Contact fields are user-editable. Keep the registry synchronized
        // whenever the submitted value differs, not only when it was blank.
        if ((existing.handler_email || "").trim() !== formData.handler_email.trim()) {
          registryUpdates.handler_email = formData.handler_email.trim();
          console.log("📝 Will update registry email:", formData.handler_email);
        }
        if ((existing.handler_phone || "").trim() !== formData.handler_phone.trim()) {
          registryUpdates.handler_phone = formData.handler_phone.trim() || null;
          console.log("📝 Will update registry phone:", formData.handler_phone);
        }
        if (
          (existing.emergency_contact || "").trim() !==
          formData.emergency_contact.trim()
        ) {
          registryUpdates.emergency_contact =
            formData.emergency_contact.trim() || null;
          console.log(
            "📝 Will update registry emergency contact:",
            formData.emergency_contact,
          );
        }
        if (!existing.breed && formData.dog_breed) {
          registryUpdates.breed = formData.dog_breed;
          console.log("📝 Will update registry breed:", formData.dog_breed);
        }
        if (!existing.dog_sex && formData.dog_sex) {
          registryUpdates.dog_sex = formData.dog_sex;
          console.log("📝 Will update registry sex:", formData.dog_sex);
        }

        // ENTRY UPDATES: Update entry form if it's missing data that the registry has
        let formUpdated = false;

        if (!formData.handler_email && existing.handler_email) {
          setFormData((prev) => ({
            ...prev,
            handler_email: existing.handler_email,
          }));
          formUpdated = true;
          console.log(
            "📝 Updated entry form email from registry:",
            existing.handler_email,
          );
        }
        if (!formData.handler_phone && existing.handler_phone) {
          setFormData((prev) => ({
            ...prev,
            handler_phone: existing.handler_phone,
          }));
          formUpdated = true;
          console.log(
            "📝 Updated entry form phone from registry:",
            existing.handler_phone,
          );
        }
        if (!formData.emergency_contact && existing.emergency_contact) {
          setFormData((prev) => ({
            ...prev,
            emergency_contact: existing.emergency_contact,
          }));
          formUpdated = true;
          console.log(
            "📝 Updated entry form emergency contact from registry:",
            existing.emergency_contact,
          );
        }
        if (!formData.dog_breed && existing.breed) {
          setFormData((prev) => ({ ...prev, dog_breed: existing.breed }));
          formUpdated = true;
          console.log(
            "📝 Updated entry form breed from registry:",
            existing.breed,
          );
        }
        if (!formData.dog_sex && existing.dog_sex) {
          setFormData((prev) => ({ ...prev, dog_sex: existing.dog_sex }));
          formUpdated = true;
          console.log(
            "📝 Updated entry form sex from registry:",
            existing.dog_sex,
          );
        }

        // Update registry if there are changes
        if (Object.keys(registryUpdates).length > 0) {
          console.log("💾 Updating registry with:", registryUpdates);

          const response = await fetch(`/api/public/trials/${trialId}/registry-sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...formData,
              verification_email: existingEntry ? lookupEmail.trim() : formData.handler_email.trim(),
            }),
          });
          const result = await response.json();
          if (!response.ok) {
            throw new Error(result.error || "Failed to update registry");
          }
        }

        if (formUpdated) {
          console.log(
            "✅ Successfully updated entry form with registry information",
          );
        }

        if (Object.keys(registryUpdates).length === 0 && !formUpdated) {
          console.log(
            "ℹ️ No bidirectional sync needed - all fields are populated",
          );
        }

        return;
      }

      // Dog doesn't exist - create new registry entry with all data
      console.log("📝 Creating new registry entry for:", formData.cwags_number);

      const response = await fetch(`/api/public/trials/${trialId}/registry-sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...formData,
          verification_email: existingEntry ? lookupEmail.trim() : formData.handler_email.trim(),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Failed to create registry entry");
      }
    } catch (error) {
      console.error("❌ Error in saveToRegistry:", error);
    }
  };

  // ============================================
  // FORM HANDLERS
  // ============================================
  const handleDivisionChange = (roundId: string, division: string) => {
    setFormData((prev) => ({
      ...prev,
      division_selections: {
        ...prev.division_selections,
        [roundId]: division,
      },
    }));
  };

  const handleJumpHeightChange = (roundId: string, jumpHeight: string) => {
    setFormData((prev) => ({
      ...prev,
      jump_height_selections: {
        ...prev.jump_height_selections,
        [roundId]: jumpHeight,
      },
    }));
  };

  const handleRoundSelection = (roundId: string, type: "regular" | "feo") => {
    if (scoredRoundIds.has(roundId)) {
      setError("A round with a recorded score cannot be removed or changed.");
      return;
    }
    setFormData((prev) => {
      const isCurrentlySelected = prev.selected_rounds.includes(roundId);
      const isCurrentlyFeo = prev.feo_selections.includes(roundId);

      if (
        isCurrentlySelected &&
        ((type === "feo" && isCurrentlyFeo) ||
          (type === "regular" && !isCurrentlyFeo))
      ) {
        // Deselect
        const newDivisions = { ...prev.division_selections };
        delete newDivisions[roundId];

        const newJumpHeights = { ...prev.jump_height_selections };
        delete newJumpHeights[roundId];

        return {
          ...prev,
          selected_rounds: prev.selected_rounds.filter((id) => id !== roundId),
          feo_selections: prev.feo_selections.filter((id) => id !== roundId),
          division_selections: newDivisions,
          jump_height_selections: newJumpHeights,
        };
      } else {
        // Select or change type
        const newSelectedRounds = isCurrentlySelected
          ? prev.selected_rounds
          : [...prev.selected_rounds, roundId];

        const newFeoSelections =
          type === "feo"
            ? isCurrentlySelected
              ? prev.feo_selections.includes(roundId)
                ? prev.feo_selections
                : [...prev.feo_selections, roundId]
              : [...prev.feo_selections, roundId]
            : prev.feo_selections.filter((id) => id !== roundId);

        return {
          ...prev,
          selected_rounds: newSelectedRounds,
          feo_selections: newFeoSelections,
        };
      }
    });
  };

  // ============================================
  // VALIDATION
  // ============================================
  const validateDivisions = (): boolean => {
    const missingDivisions: string[] = [];

    formData.selected_rounds.forEach((roundId) => {
      const round = trialRounds.find((r) => r.id === roundId);
      if (requiresDivision(round?.trial_classes?.class_name)) {
        if (!formData.division_selections[roundId]) {
          const className = round?.trial_classes?.class_name || "Unknown";
          missingDivisions.push(`${className} - ${formatRoundLabel(round?.round_number)}`);
        }
      }
    });

    if (missingDivisions.length > 0) {
      setError(`Please select a division for: ${missingDivisions.join(", ")}`);
      return false;
    }

    return true;
  };

  const validateRegistryIdentityBeforeSubmit = (): boolean => {
    if (registrationPending) {
      if (!registryVerification?.cwags_number?.startsWith("PENDING-")) {
        setError("Use the Waiting for C-WAGS Number section before submitting.");
        return false;
      }
      if (!formData.handler_name.trim() || !formData.dog_call_name.trim() || !formData.handler_email.trim() || !formData.handler_phone.trim()) {
        setError("Handler name, dog name, email, and phone number are required.");
        return false;
      }
      return true;
    }
    let formattedNumber: string;

    try {
      formattedNumber = cleanCwagsNumber(formData.cwags_number);
    } catch (validationError) {
      setError(
        validationError instanceof Error
          ? validationError.message
          : "Invalid C-WAGS number",
      );
      return false;
    }

    if (
      !registryVerification ||
      registryVerification.cwags_number !== formattedNumber
    ) {
      setError(
        "Please click the Lookup button beside the C-WAGS number before submitting your entry.",
      );

      setTimeout(() => {
        document
          .getElementById("cwags-lookup-section")
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 0);

      return false;
    }

    if (!formData.handler_name.trim() || !formData.dog_call_name.trim()) {
      setError("Handler name and dog call name are required.");
      return false;
    }

    if (registryVerification.status === "existing") {
      const handlerMatches =
        normalizeIdentityValue(formData.handler_name) ===
        normalizeIdentityValue(registryVerification.handler_name);
      const dogMatches =
        normalizeIdentityValue(formData.dog_call_name) ===
        normalizeIdentityValue(registryVerification.dog_call_name);

      if (!handlerMatches || !dogMatches) {
        setError(
          `This C-WAGS number belongs to ${registryVerification.handler_name || "the registered handler"} / ${registryVerification.dog_call_name || "the registered dog"}. Restore the registry names or use a different C-WAGS number.`,
        );
        return false;
      }
    }

    return true;
  };

  // ============================================
  // SUBMISSION
  // ============================================
  const performSubmit = async () => {
    if (!validateRegistryIdentityBeforeSubmit()) {
      return;
    }

    // Check required fields
    if (!formData.handler_email || !formData.handler_email.trim()) {
      setError("Handler email is required");
      return;
    }

    if (!formData.waiver_accepted) {
      setError("You must accept the waiver before submitting");
      return;
    }

    const missingJumpHeight = formData.selected_rounds.find((roundId) => {
      const round = trialRounds.find((item) => item.id === roundId);
      return requiresJumpHeight(
        round?.trial_classes?.class_type,
        round?.trial_classes?.class_name,
        round?.trial_classes?.class_level,
      ) && !formData.jump_height_selections[roundId];
    });
    if (missingJumpHeight) {
      setError("Please select a jump height for every selected Rally, Games, or Obedience 2–5 round.");
      return;
    }

    if (!validateDivisions()) {
      return;
    }

    if (existingEntry && originalFormData) {
      const currentSelections = formData.selected_rounds.length;
      const originalSelections = originalFormData.selected_rounds.length;

      if (currentSelections !== originalSelections) {
        setConfirmationData({ originalSelections, currentSelections });
        setShowConfirmDialog(true);
        return;
      }
    }

    await handleConfirmedSubmit();
  };

  const handleConfirmedSubmit = async () => {
    setShowConfirmDialog(false);

    if (!validateRegistryIdentityBeforeSubmit()) {
      return;
    }

    // ✅ FIX 1: Prevent double submission - check if already submitting
    if (submitting) {
      console.log(
        "⚠️ Submission already in progress, ignoring duplicate click",
      );
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const authoritativeHandlerName =
        registryVerification?.status === "existing"
          ? registryVerification.handler_name || formData.handler_name
          : formData.handler_name;
      const authoritativeDogCallName =
        registryVerification?.status === "existing"
          ? registryVerification.dog_call_name || formData.dog_call_name
          : formData.dog_call_name;

      // All entry, selection, capacity, fee, score-protection, and journal
      // writes now run through the controlled public server transaction.
      const headers: HeadersInit = { "Content-Type": "application/json" };
      if (pendingEditOnly) {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
      }
      const entryResponse = await fetch(`/api/public/trials/${trialId}/entries`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          ...formData,
          jump_height_selections: Object.fromEntries(
            formData.selected_rounds.flatMap((roundId) => {
              const round = trialRounds.find((item) => item.id === roundId);
              return requiresJumpHeight(
                round?.trial_classes?.class_type,
                round?.trial_classes?.class_name,
                round?.trial_classes?.class_level,
              ) && formData.jump_height_selections[roundId]
                ? [[roundId, formData.jump_height_selections[roundId]]]
                : [];
            }),
          ),
          verification_email: existingEntry ? lookupEmail.trim() : formData.handler_email.trim(),
          verification_phone: pendingLookupPhone.trim(),
          registration_pending: registrationPending,
          staff_edit: pendingEditOnly,
          handler_name: authoritativeHandlerName,
          dog_call_name: authoritativeDogCallName,
        }),
      });
      const entryResult = await entryResponse.json();
      if (!entryResponse.ok) {
        throw new Error(
          entryResult.detail
            ? `${entryResult.error || "Failed to save entry"} ${entryResult.detail}`
            : entryResult.error || "Failed to save entry",
        );
      }
      await saveToRegistry();

      const waitlistedIds = new Set<string>(entryResult.waitlistedRoundIds || []);
      const acceptedRounds = formData.selected_rounds
        .filter((roundId) => !waitlistedIds.has(roundId))
        .map((roundId) => {
          const round = trialRounds.find((item) => item.id === roundId);
          return `${round?.trial_classes?.class_name || "Unknown class"}, ${formatRoundLabel(round?.round_number)}`;
        });
      const waitlistedRounds = (entryResult.conflicts || []).map(
        (conflict: any) =>
          `${conflict.class_name}, ${formatRoundLabel(conflict.round_number)} ` +
          `(${conflict.occupied_places}/${conflict.max_entries} places filled)`,
      );

      setFormData((prev) => ({
        ...prev,
        cwags_number: entryResult.cwagsNumber || registryVerification?.cwags_number || prev.cwags_number,
        handler_name: entryResult.authoritativeHandlerName || authoritativeHandlerName,
        dog_call_name: entryResult.authoritativeDogCallName || authoritativeDogCallName,
      }));
      setAcceptedNotice(
        acceptedRounds.length ? `Accepted rounds: ${acceptedRounds.join("; ")}.` : null,
      );
      setWaitlistNotice(
        waitlistedRounds.length
          ? `Waitlisted rounds: ${waitlistedRounds.join("; ")}. The trial secretary can promote each waitlisted round individually if space becomes available.`
          : null,
      );
      setWaitlistedRoundIds(waitlistedIds);
      setConfirmedTotalFee(
        Number.isFinite(Number(entryResult.totalFee))
          ? Number(entryResult.totalFee)
          : null,
      );
      setConfirmedPricing(entryResult.pricing || null);
      setSuccess(true);
      if (entryResult.success) return;

      throw new Error("The server did not confirm the saved entry");

      /* Retired browser-write implementation retained temporarily for
         deployment rollback reference. It is deliberately not executable and
         will be deleted after the RLS migration is verified in production.
      // ✅ FIX 2: Check for recent duplicate submissions (within last 60 seconds)
      const sixtySecondsAgo = new Date(Date.now() - 60000).toISOString();

      const { data: recentDuplicates, error: dupCheckError } = await supabase
        .from("entries")
        .select("id, submitted_at")
        .eq("trial_id", trialId)
        .eq("cwags_number", formData.cwags_number)
        .gte("submitted_at", sixtySecondsAgo);

      if (dupCheckError) {
        console.warn("Could not check for recent duplicates:", dupCheckError);
      } else if (recentDuplicates && recentDuplicates.length > 0) {
        const secondsAgo = Math.floor(
          (Date.now() - new Date(recentDuplicates[0].submitted_at).getTime()) /
            1000,
        );
        setError(
          `This entry was just submitted ${secondsAgo} seconds ago. Please wait before resubmitting.`,
        );
        setSubmitting(false);
        return;
      }

      await saveToRegistry();

      let primaryEntryId: string;
      let isNewEntry = false;

      const { data: existingEntries, error: findError } = await supabase
        .from("entries")
        .select("id, handler_name, dog_call_name, entry_status")
        .eq("trial_id", trialId)
        .eq("cwags_number", formData.cwags_number)
        .order("submitted_at", { ascending: true });

      if (findError) {
        throw new Error(
          "Failed to find existing entries: " + findError.message,
        );
      }

      // Capacity is checked server-side so the public browser does not need
      // permission to count other competitors' entries.
      const existingEntryId = existingEntries?.[0]?.id || null;
      const capacityResponse = await fetch(`/api/trials/${trialId}/capacity`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selected_round_ids: formData.selected_rounds,
          exclude_entry_id: existingEntryId,
        }),
      });

      const capacityResult = await capacityResponse.json();
      if (!capacityResponse.ok) {
        throw new Error(
          capacityResult.error || "Failed to check round capacity.",
        );
      }

      const capacityConflicts = capacityResult.conflicts || [];
      const conflictRoundIds = new Set<string>(
        capacityConflicts.map((conflict: any) => conflict.trial_round_id),
      );
      const shouldWaitlist = capacityConflicts.length > 0;
      const allSelectionsWaitlisted =
        formData.selected_rounds.length > 0 &&
        formData.selected_rounds.every((roundId) => conflictRoundIds.has(roundId));
      const conflictSummary = shouldWaitlist
        ? capacityConflicts
            .map(
              (conflict: any) =>
                `${conflict.class_name}, Round ${conflict.round_number} ` +
                `(${conflict.occupied_places}/${conflict.max_entries} places filled)`,
            )
            .join("; ")
        : "";
      const acceptedRoundSummary = formData.selected_rounds
        .filter((roundId) => !conflictRoundIds.has(roundId))
        .map((roundId) => {
          const round = trialRounds.find((item) => item.id === roundId);
          const className = round?.trial_classes?.class_name || "Unknown class";
          return `${className}, Round ${round?.round_number || 1}`;
        })
        .join("; ");
      const totalFee = formData.selected_rounds.reduce((sum, roundId) => {
        if (conflictRoundIds.has(roundId)) return sum;
        const round = trialRounds.find((item) => item.id === roundId);
        const isFeo = formData.feo_selections.includes(roundId);
        return (
          sum +
          (isFeo && round?.trial_classes?.feo_price
            ? round.trial_classes.feo_price
            : round?.trial_classes?.entry_fee || 0)
        );
      }, 0);

      if (existingEntries && existingEntries.length > 0) {
        primaryEntryId = existingEntries[0].id;
        isNewEntry = false;

        console.log(`✅ Found existing entry record: ${primaryEntryId}`);

        // ✅ ADD THIS DEBUGGING BLOCK:
        console.log(
          "🔍 DEBUG: FULL formData state:",
          JSON.stringify(formData, null, 2),
        );

        console.log("🔍 DEBUG: About to update entry with:", {
          primaryEntryId,
          close_to_titles: formData.close_to_titles,
          volunteer_preferences: formData.volunteer_preferences,
        });

        // Only update if there's actual data
        const updateData: any = {};

        // Keep this trial's entry synchronized with contact edits. Registry
        // synchronization is handled separately.
        updateData.handler_email = formData.handler_email.trim();
        updateData.handler_phone = formData.handler_phone.trim();
        updateData.emergency_contact = formData.emergency_contact?.trim() || null;

        if (allSelectionsWaitlisted) {
          updateData.entry_status = "waitlisted";
        } else if (existingEntries[0].entry_status === "waitlisted") {
          updateData.entry_status = "submitted";
        }

        if (formData.close_to_titles && formData.close_to_titles.trim()) {
          updateData.close_to_titles = formData.close_to_titles;
        }

        // Check if volunteer_preferences has any actual selections (not just empty objects)
        const hasVolunteerData = Object.keys(
          formData.volunteer_preferences,
        ).some((dayKey) => {
          const dayPrefs = formData.volunteer_preferences[dayKey];
          return Object.values(dayPrefs).some((val) => val === true);
        });

        if (hasVolunteerData) {
          updateData.volunteer_preferences = formData.volunteer_preferences;
        }

        // Only call update if there's something to update
        if (Object.keys(updateData).length > 0) {
          const updateResult = await simpleTrialOperations.updateEntry(
            primaryEntryId,
            updateData,
          );

          console.log("🔍 DEBUG: Update result:", updateResult);

          if (!updateResult.success) {
            console.error("❌ Update failed:", updateResult.error);
          } else {
            console.log(
              "✅ Updated existing entry with volunteer/titles preferences",
            );
          }
        }

        if (existingEntries.length > 1) {
          console.warn(
            `⚠️ Found ${existingEntries.length} entry records for ${formData.cwags_number}. This indicates duplicate entries.`,
          );
        }
      } else {
        isNewEntry = true;
        const entryData = {
          trial_id: trialId,
          handler_name: authoritativeHandlerName,
          dog_call_name: authoritativeDogCallName,
          cwags_number: formData.cwags_number,
          dog_breed: formData.dog_breed,
          dog_sex: formData.dog_sex,
          handler_email: formData.handler_email,
          handler_phone: formData.handler_phone,
          emergency_contact: formData.emergency_contact?.trim() || null,
          is_junior_handler: formData.is_junior_handler,
          waiver_accepted: formData.waiver_accepted,
          close_to_titles: formData.close_to_titles || null, // ← ADD THIS
          volunteer_preferences: formData.volunteer_preferences || null, // ← ADD THIS
          total_fee: totalFee,
          payment_status: "pending",
          entry_status: allSelectionsWaitlisted ? "waitlisted" : "submitted",
        };

        // ✅ FIX 3: createEntry now has duplicate checking built in
        const createResult = await simpleTrialOperations.createEntry(entryData);
        if (!createResult.success) {
          throw new Error(createResult.error as string);
        }

        primaryEntryId = createResult.data.id;
        console.log("✅ Created new entry record:", primaryEntryId);
      }

      // ============================================
      // SYNC ENTRY SELECTIONS (Score-Aware)
      // ============================================
      console.log("🔄 Using score-aware sync for entry selections...");

      // Build the complete list of desired selections
      const allDesiredSelections = await Promise.all(
        formData.selected_rounds.map(async (roundId) => {
          const round = trialRounds.find((r) => r.id === roundId);
          const division = formData.division_selections[roundId] || null;
          const jumpHeight = formData.jump_height_selections[roundId] || null;
          const isFeo = formData.feo_selections.includes(roundId);

          let entryFee = round?.trial_classes?.entry_fee || 0;
          let entryType: "regular" | "feo" = "regular";

          if (isFeo && round?.trial_classes?.feo_price) {
            entryFee = round.trial_classes.feo_price;
            entryType = "feo";
          }

          const gamesSubclass = round?.trial_classes?.games_subclass || null;

          // ✅ Calculate the correct running position for THIS SPECIFIC ROUND (exclude withdrawn)
          const { data: existingInRound } = await supabase
            .from("entry_selections")
            .select("running_position")
            .eq("trial_round_id", roundId)
            .not("entry_status", "in", NON_ACTIVE_SELECTION_STATUSES_FILTER)
            .order("running_position", { ascending: false })
            .limit(1);

          const nextPosition =
            existingInRound && existingInRound.length > 0
              ? (existingInRound[0].running_position || 0) + 1
              : 1;

          return {
            trial_round_id: roundId,
            entry_type: entryType,
            fee: entryFee,
            running_position: conflictRoundIds.has(roundId) ? null : nextPosition,
            entry_status: conflictRoundIds.has(roundId)
              ? ("waitlisted" as const)
              : ("entered" as const),
            division: division,
            games_subclass: gamesSubclass,
            jump_height: jumpHeight,
          };
        }),
      );

      // This will preserve selections with scores!
      const syncResult = await simpleTrialOperations.createEntrySelections(
        primaryEntryId,
        allDesiredSelections,
      );

      if (!syncResult.success) {
        throw new Error(syncResult.error as string);
      }

      if (syncResult.warning) {
        console.warn("⚠️ SCORE PROTECTION:", syncResult.warning);
      }

      console.log("✅ Entry selections synced successfully");

      // Recalculate total_fee after sync
      const { data: postSyncSelections, error: feeRecalcError } = await supabase
        .from("entry_selections")
        .select("fee, entry_status")
        .eq("entry_id", primaryEntryId);

      let finalTotalFee = 0; // Will be calculated from selections
      if (!feeRecalcError && postSyncSelections) {
        const recalculatedTotalFee = postSyncSelections.reduce(
          (sum, s) =>
            isBillableSelection(s.entry_status) ? sum + (s.fee || 0) : sum,
          0,
        );
        finalTotalFee = recalculatedTotalFee;

        await simpleTrialOperations.updateEntry(primaryEntryId, {
          total_fee: recalculatedTotalFee,
          amount_owed: recalculatedTotalFee,
        });

        console.log(
          `✅ Recalculated total fee: $${recalculatedTotalFee} (based on ${postSyncSelections.length} selections)`,
        );
      }

      // ✅ LOG TO JOURNAL WITH SNAPSHOT - Query ACTUAL selections from database
      console.log("📝 Building journal entry from actual database state...");

      const { data: actualSelections, error: actualSelectionsError } =
        await supabase
          .from("entry_selections")
          .select(
            `
    trial_round_id,
    fee,
    division,
    entry_type,
    jump_height,
    trial_rounds (
      round_number,
      trial_classes (
        class_name,
        trial_days (
          day_number,
          trial_date
        )
      )
    )
  `,
          )
          .eq("entry_id", primaryEntryId);

      if (actualSelectionsError) {
        console.error(
          "❌ Failed to get actual selections for journal:",
          actualSelectionsError,
        );
      }

      // Build class details from ACTUAL selections in database
      const { data: allCurrentSelections, error: selectionsError } =
        await supabase
          .from("entry_selections")
          .select(
            `
    *,
    trial_rounds!inner(
      round_number,
      trial_classes!inner(
        class_name,
        trial_days!inner(
          day_number,
          trial_date
        )
      )
    )
  `,
          )
          .eq("entry_id", primaryEntryId);

      if (selectionsError) {
        console.error(
          "⚠️ Failed to fetch current selections for journal:",
          selectionsError,
        );
      }

      // Build class details from ACTUAL current state in database
      const classDetails = (allCurrentSelections || []).map(
        (selection: any) => ({
          class_name:
            selection.trial_rounds?.trial_classes?.class_name || "Unknown",
          round: selection.trial_rounds?.round_number || 1,
          fee: selection.fee,
          entry_status: selection.entry_status,
          division: selection.division || undefined,
          entry_type: selection.entry_type,
          day_number:
            selection.trial_rounds?.trial_classes?.trial_days?.day_number,
          trial_date:
            selection.trial_rounds?.trial_classes?.trial_days?.trial_date,
          created_at: selection.created_at,
        }),
      );

      console.log(
        "📊 Logging to journal with ALL current selections:",
        classDetails.length,
      );

      // This function automatically detects if it's new or modified!
      await logEntrySubmittedOrModified(
        trialId,
        primaryEntryId,
        {
          handler_name: authoritativeHandlerName,
          dog_call_name: authoritativeDogCallName,
          cwags_number: formData.cwags_number,
          handler_email: formData.handler_email,
          handler_phone: formData.handler_phone,
          emergency_contact: formData.emergency_contact,
          total_fee: finalTotalFee,
        },
        classDetails, // ✅ Now contains ALL current classes, not just new ones
      );

      setFormData((prev) => ({
        ...prev,
        cwags_number: registryVerification?.cwags_number || prev.cwags_number,
        handler_name: authoritativeHandlerName,
        dog_call_name: authoritativeDogCallName,
      }));
      setAcceptedNotice(
        acceptedRoundSummary ? `Accepted rounds: ${acceptedRoundSummary}.` : null,
      );
      setWaitlistNotice(
        shouldWaitlist
          ? `Waitlisted rounds: ${conflictSummary}. The trial secretary can promote each waitlisted round individually if space becomes available.`
          : null,
      );
      setWaitlistedRoundIds(new Set(conflictRoundIds));
      setSuccess(true);
      console.log(
        `✅ Entry ${isNewEntry ? "submitted" : "updated"} successfully${shouldWaitlist ? " and waitlisted" : ""}`,
      );
      */
    } catch (err) {
      console.error("❌ Error submitting entry:", err);
      setError(err instanceof Error ? err.message : "Failed to submit entry");
    } finally {
      // ✅ FIX 4: Always re-enable after attempt
      setSubmitting(false);
    }
  };

  // ============================================
  // GROUP ROUNDS BY DAY
  // ============================================
  const roundsByDay = trialRounds.reduce(
    (acc, round) => {
      if (!round.trial_classes?.trial_days) return acc;

      const dayNumber = round.trial_classes.trial_days.day_number;
      if (!acc[dayNumber]) {
        acc[dayNumber] = [];
      }
      acc[dayNumber].push(round);
      return acc;
    },
    {} as Record<number, TrialRound[]>,
  );

  Object.keys(roundsByDay).forEach((day) => {
    roundsByDay[parseInt(day)].sort((a, b) => {
      const orderA = getClassOrder(a.trial_classes?.class_name || "");
      const orderB = getClassOrder(b.trial_classes?.class_name || "");
      if (orderA !== orderB) return orderA - orderB;
      return a.round_number - b.round_number;
    });
  });

  const selectedEntrySubtotal = formData.selected_rounds.reduce((total, roundId) => {
    const round = trialRounds.find((item) => item.id === roundId);
    if (!round) return total;
    const isFeo = formData.feo_selections.includes(roundId);
    return total + Number(isFeo ? round.trial_classes?.feo_price || 0 : round.trial_classes?.entry_fee || 0);
  }, 0);
  const estimatedDeals = pricingDeals.reduce<Array<{ deal: PublicPricingDeal; discount: number }>>((matches, deal) => {
    const selected = formData.selected_rounds
      .map((id) => trialRounds.find((round) => round.id === id))
      .filter((round): round is TrialRound => Boolean(round));
    const eligible = selected.filter((round) => deal.count_feo || !formData.feo_selections.includes(round.id));
    const required = Number(deal.required_count || 1);
    let qualifies = false;
    if (deal.qualification_type === "regular_runs") qualifies = eligible.length >= required;
    else if (deal.qualification_type === "class_runs") qualifies = eligible.filter((round) => deal.class_ids?.includes(round.trial_class_id)).length >= required;
    else if (deal.qualification_type === "day_runs") qualifies = eligible.filter((round) => deal.day_numbers?.includes(round.trial_classes?.trial_days?.day_number || 0)).length >= required;
    else if (deal.qualification_type === "trial_runs" || deal.qualification_type === "league_runs") qualifies = eligible.length >= required;
    else if (deal.qualification_type === "early_entry") qualifies = Boolean(deal.deadline_at && Date.now() <= new Date(deal.deadline_at).getTime());
    else if (deal.qualification_type === "seminar") qualifies = formData.seminar_requested;
    if (!qualifies) return matches;
    const discount = Math.max(0, Math.min(selectedEntrySubtotal, deal.reward_type === "percent" ? selectedEntrySubtotal * Number(deal.reward_value || 0) / 100 : Number(deal.reward_value || 0)));
    return discount > 0 ? [...matches, { deal, discount }] : matches;
  }, []);
  const stackableEstimate = estimatedDeals.filter(({ deal }) => deal.allow_stacking);
  const bestNonStackableEstimate = estimatedDeals.filter(({ deal }) => !deal.allow_stacking).sort((a, b) => b.discount - a.discount || b.deal.priority - a.deal.priority)[0];
  const estimatedDiscount = Math.min(selectedEntrySubtotal, stackableEstimate.reduce((total, item) => total + item.discount, 0) + (bestNonStackableEstimate?.discount || 0));
  const estimatedAppliedDeals = [...stackableEstimate, ...(bestNonStackableEstimate ? [bestNonStackableEstimate] : [])];
  const formatOffer = (deal: PublicPricingDeal) => {
    const saving = deal.reward_type === "percent" ? `${Number(deal.reward_value)}% off` : `$${Number(deal.reward_value).toFixed(2)} off`;
    const runs = `${Number(deal.required_count || 1)} ${deal.count_feo ? "runs" : "regular runs"}`;
    if (deal.qualification_type === "class_runs") return `${deal.name} — enter ${runs} in the selected class${Number(deal.required_count || 1) === 1 ? "" : "es"}; ${saving}.`;
    if (deal.qualification_type === "day_runs") return `${deal.name} — enter ${runs} on the selected day; ${saving}.`;
    if (deal.qualification_type === "early_entry") return `${deal.name} — enter before the listed deadline; ${saving}.`;
    if (deal.qualification_type === "seminar") return `${deal.name} — add the seminar package; ${saving}.`;
    return `${deal.name} — enter ${runs}; ${saving}.`;
  };

  // ============================================
  // EFFECTS
  // ============================================
  useEffect(() => {
    if (trialId) {
      loadTrialData();
    }
  }, [trialId]);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const cwagsParam = urlParams.get("cwags");
    const pendingParam = urlParams.get("pending") === "true";
    const pendingEditParam = urlParams.get("edit") === "true";
    const entryIdParam = urlParams.get("entryId") || "";
    const dogParam = urlParams.get("dog") || "";

    if (pendingParam) {
      setRegistrationPending(true);
      setPendingEditOnly(pendingEditParam);
      if (pendingEditParam && entryIdParam) {
        void loadStaffPendingEntry(entryIdParam);
        return;
      }
      if (dogParam) {
        setPendingLookupDog(dogParam);
        setFormData((prev) => ({ ...prev, dog_call_name: dogParam }));
      }
      return;
    }

    if (cwagsParam) {
      console.log("Auto-populating C-WAGS number from URL:", cwagsParam);
      setCwagsInputValue(cwagsParam);
      setFormData((prev) => ({ ...prev, cwags_number: cwagsParam }));

    }
  }, []);

  // ============================================
  // RENDER
  // ============================================
  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="h-8 w-8 animate-spin mx-auto mb-4" />
          <p>Loading trial information...</p>
        </div>
      </div>
    );
  }

  if (!trial) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Alert className="max-w-md">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            Trial not found or entries are not currently open.
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  // Check entry status
  if (!staffEditAuthorized && trial.entry_status === "draft") {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-50 flex items-center justify-center p-6">
        <Card className="max-w-2xl w-full">
          <CardHeader className="text-center">
            <div className="flex justify-center mb-4">
              <Clock className="h-16 w-16 text-blue-600" />
            </div>
            <CardTitle className="text-3xl mb-2">{trial.trial_name}</CardTitle>
            <CardDescription className="text-lg">
              {(() => {
                const [y, m, d] = trial.start_date.split("-").map(Number);
                return new Date(y, m - 1, d, 12, 0, 0).toLocaleDateString(
                  "en-US",
                  {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  },
                );
              })()}
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center space-y-4">
            <Badge className="bg-blue-100 text-blue-800 text-lg px-6 py-2">
              Registration Opening Soon
            </Badge>
            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                Entries for this trial are not yet open. Please check back later
                or contact the trial secretary for more information.
              </AlertDescription>
            </Alert>
            {trial.entry_open_at && new Date(trial.entry_open_at).getTime() > countdownNow && (
              <div className="rounded-lg border border-blue-200 bg-white p-5 space-y-2">
                <p className="text-sm text-gray-600">Entries open in</p>
                <p className="text-3xl font-bold tabular-nums text-blue-700">
                  {formatEntryCountdown(new Date(trial.entry_open_at).getTime() - countdownNow)}
                </p>
                <p className="text-sm text-gray-700">
                  {formatTrialDateTime(
                    trial.entry_open_at,
                    trial.entry_timezone || "America/Edmonton",
                  )}
                </p>
              </div>
            )}
            <p className="text-gray-600">
              This page will be updated once registration opens.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!staffEditAuthorized && trial.entry_status === "closed") {
    return (
      <div className="min-h-screen bg-gradient-to-br from-red-50 to-pink-50 flex items-center justify-center p-6">
        <Card className="max-w-2xl w-full">
          <CardHeader className="text-center">
            <div className="flex justify-center mb-4">
              <Lock className="h-16 w-16 text-red-600" />
            </div>
            <CardTitle className="text-3xl mb-2">{trial.trial_name}</CardTitle>
            <CardDescription className="text-lg">
              {(() => {
                const [y, m, d] = trial.start_date.split("-").map(Number);
                return new Date(y, m - 1, d, 12, 0, 0).toLocaleDateString(
                  "en-US",
                  {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  },
                );
              })()}
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center space-y-4">
            <Badge className="bg-red-100 text-red-800 text-lg px-6 py-2">
              Registration Closed
            </Badge>
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                This trial is no longer accepting new entries. Please contact
                the trial secretary if you have questions.
              </AlertDescription>
            </Alert>
            {trial.secretary_email && (
              <p className="text-gray-600">
                Trial Secretary: {trial.secretary_email}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (success) {
    // Build detailed list of selected classes
    const selectedClassDetails = formData.selected_rounds
      .map((roundId) => {
        const round = trialRounds.find((r) => r.id === roundId);
        if (!round) return null;

        const isFeo = formData.feo_selections.includes(roundId);
        const division = formData.division_selections[roundId];
        const fee =
          isFeo && round.trial_classes?.feo_price
            ? round.trial_classes.feo_price
            : round.trial_classes?.entry_fee || 0;

        // ✅ FIX: Manual date parsing to avoid timezone shift
        let dayInfo = "TBD";
        if (round.trial_classes?.trial_days?.trial_date) {
          const dateString = round.trial_classes.trial_days.trial_date;
          const [year, month, day] = dateString.split("-").map(Number);
          const date = new Date(year, month - 1, day, 12, 0, 0); // Noon to avoid timezone issues

          dayInfo = date.toLocaleDateString("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric",
          });
        }

        const jumpHeight = formData.jump_height_selections[roundId];

        return {
          className: round.trial_classes?.class_name || "Unknown",
          roundNumber: round.round_number || 1,
          entryType: isFeo ? "FEO" : "Regular",
          division: division || null,
          fee: fee,
          isWaitlisted: waitlistedRoundIds.has(roundId),
          dayInfo: dayInfo,
          jumpHeight: jumpHeight || null,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    // Calculate total
    const runTotal = selectedClassDetails.reduce(
      (sum, item) => sum + (item?.isWaitlisted ? 0 : item?.fee || 0),
      0,
    );
    const seminarFee = formData.seminar_requested && seminar?.is_open ? Number((formData.seminar_seat_type === 'handler' ? (seminar as any).handler_fee : (seminar as any).audit_fee) || 0) : 0;
    const activeSeminarRuns = selectedClassDetails.filter((item) => !item.isWaitlisted);
    const classBundleEnabled = formData.seminar_requested && formData.seminar_seat_type === 'handler' && seminar?.class_bundle_enabled === true;
    const highestRunByClass = new Map<string, number>();
    activeSeminarRuns.forEach((item) => {
      highestRunByClass.set(item.className, Math.max(highestRunByClass.get(item.className) || 0, Number(item.fee || 0)));
    });
    const freeClassRunDiscount = classBundleEnabled
      ? Array.from(highestRunByClass.values()).reduce((sum, fee) => sum + fee, 0)
      : 0;
    const eligibleRoundCount = trialRounds.length;
    const thresholdMet = seminar?.class_bundle_qualification_mode === 'minimum_runs'
      ? activeSeminarRuns.length >= Number(seminar.class_bundle_required_runs || 1)
      : activeSeminarRuns.length >= eligibleRoundCount;
    const remainingRunDiscount = classBundleEnabled && thresholdMet
      ? Math.max(0, runTotal - freeClassRunDiscount) * (Number(seminar?.class_bundle_remaining_percent || 0) / 100)
      : 0;
    const seminarDiscount = classBundleEnabled
      ? freeClassRunDiscount + remainingRunDiscount
      : formData.seminar_requested && formData.seminar_seat_type === 'handler' && activeSeminarRuns.filter(item => item.entryType === 'Regular').length >= Number(seminar?.required_regular_runs || 1)
        ? Number(seminar?.trial_discount || 0)
        : 0;
    const calculatedTotalFee = runTotal + seminarFee - seminarDiscount;
    const totalFee = confirmedTotalFee ?? calculatedTotalFee;

    // If updating, show what changed
    const isUpdate = existingEntry !== null;
    const changes = [];

    if (isUpdate && originalFormData) {
      // Check for added rounds
      const addedRounds = formData.selected_rounds.filter(
        (id) => !originalFormData.selected_rounds.includes(id),
      );
      if (addedRounds.length > 0) {
        changes.push(`Added ${addedRounds.length} class(es)`);
      }

      // Check for removed rounds
      const removedRounds = originalFormData.selected_rounds.filter(
        (id) => !formData.selected_rounds.includes(id),
      );
      if (removedRounds.length > 0) {
        changes.push(`Removed ${removedRounds.length} class(es)`);
      }

      // Check for FEO changes
      const feoChanges = formData.selected_rounds.filter((id) => {
        const wasFEO = originalFormData.feo_selections.includes(id);
        const isFeo = formData.feo_selections.includes(id);
        return wasFEO !== isFeo;
      });
      if (feoChanges.length > 0) {
        changes.push(`Changed FEO status on ${feoChanges.length} class(es)`);
      }

      // Check for division changes
      const divisionChanges = formData.selected_rounds.filter((id) => {
        const oldDiv = originalFormData.division_selections[id];
        const newDiv = formData.division_selections[id];
        return oldDiv !== newDiv;
      });
      if (divisionChanges.length > 0) {
        changes.push(`Changed division on ${divisionChanges.length} class(es)`);
      }
    }

    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <Card className="max-w-3xl w-full">
          <CardHeader className="text-center">
            <div
              className={`mx-auto w-16 h-16 rounded-full flex items-center justify-center mb-4 ${
                waitlistNotice ? "bg-yellow-100" : "bg-green-100"
              }`}
            >
              {waitlistNotice ? (
                <Clock className="h-10 w-10 text-yellow-700" />
              ) : (
                <CheckCircle className="h-10 w-10 text-green-600" />
              )}
            </div>
            <CardTitle className="text-2xl">
              {waitlistNotice
                ? acceptedNotice
                  ? "Entry Received — Some Rounds Are Waitlisted"
                  : "Entry Received — All Selected Rounds Are Waitlisted"
                : `Entry ${isUpdate ? "Updated" : "Submitted"} Successfully!`}
            </CardTitle>
            <CardDescription>
              {waitlistNotice
                ? acceptedNotice
                  ? `Your entry for ${trial.trial_name} was received. Available rounds were accepted and full rounds were waitlisted.`
                  : `Your entry for ${trial.trial_name} was received, but every selected round is currently full.`
                : `Your entry for ${trial.trial_name} has been ${isUpdate ? "updated" : "received"}.`}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {acceptedNotice && (
              <Alert className="border-green-300 bg-green-50">
                <CheckCircle className="h-4 w-4 text-green-700" />
                <AlertDescription className="text-green-900">
                  <strong>Accepted.</strong> {acceptedNotice}
                </AlertDescription>
              </Alert>
            )}

            {waitlistNotice && (
              <Alert className="border-yellow-300 bg-yellow-50">
                <Clock className="h-4 w-4 text-yellow-700" />
                <AlertDescription className="text-yellow-900">
                  <strong>Waitlist notice.</strong>{" "}
                  {waitlistNotice}
                </AlertDescription>
              </Alert>
            )}

            {/* Basic Info */}
            <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
              <h3 className="font-semibold text-orange-900 mb-2">
                Entry Information
              </h3>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div>
                  <strong>Handler:</strong> {formData.handler_name}
                </div>
                <div>
                  <strong>Dog:</strong> {formData.dog_call_name}
                </div>
                <div>
                  <strong>C-WAGS Number:</strong> {registrationPending ? "Waiting for number" : formData.cwags_number}
                </div>
                <div>
                  <strong>Total Classes:</strong>{" "}
                  {formData.selected_rounds.length}
                </div>
              </div>
            </div>

            {/* Changes Summary (if update) */}
            {isUpdate && changes.length > 0 && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <h3 className="font-semibold text-blue-900 mb-2">
                  Changes Made
                </h3>
                <ul className="text-sm space-y-1">
                  {changes.map((change, idx) => (
                    <li key={idx} className="flex items-center gap-2">
                      <span className="text-blue-600">•</span>
                      {change}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Detailed Class List */}
            <div className="bg-white border border-gray-200 rounded-lg p-4">
              <h3 className="font-semibold text-gray-900 mb-3">
                {isUpdate ? "Current Class Selections" : "Classes Selected"}
              </h3>
              <div className="space-y-2">
                {selectedClassDetails.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-3 bg-gray-50 rounded border border-gray-200"
                  >
                    <div className="flex-1">
                      <div className="font-medium text-gray-900">
                        {item?.className || "Unknown"} - {formatRoundLabel(item?.roundNumber)}
                      </div>
                      {item?.isWaitlisted && (
                        <Badge className="mt-1 bg-yellow-100 text-yellow-900 border border-yellow-300">
                          WAITLISTED
                        </Badge>
                      )}
                      <div className="text-sm text-gray-600 flex items-center gap-3 mt-1">
                        <span>{item?.dayInfo || "TBD"}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-medium ${
                            item?.entryType === "FEO"
                              ? "bg-purple-100 text-purple-700"
                              : "bg-gray-100 text-gray-700"
                          }`}
                        >
                          {item?.entryType || "Regular"}
                        </span>
                        {item?.division && (
                          <span className="px-2 py-0.5 rounded text-xs font-medium bg-blue-100 text-blue-700">
                            Division {item.division}
                          </span>
                        )}
                        {item?.jumpHeight && (
                          <span className="px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-700 border border-green-300">
                            {item.jumpHeight}" jump
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-semibold text-gray-900">
                        {item?.isWaitlisted
                          ? `$0.00 (${(item?.fee || 0).toFixed(2)} if promoted)`
                          : `$${(item?.fee || 0).toFixed(2)}`}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Total */}
              <div className="mt-4 pt-4 border-t border-gray-200">
                {seminarFee > 0 && <><div className="flex justify-between text-sm"><span>Seminar ({formData.seminar_seat_type === 'handler' ? 'handler space' : 'audit space'})</span><span>${seminarFee.toFixed(2)}</span></div>{seminarDiscount > 0 && <div className="flex justify-between text-sm text-green-700"><span>{classBundleEnabled ? 'Seminar class-package discount' : 'One-time handler package discount (not per run)'}</span><span>-${seminarDiscount.toFixed(2)}</span></div>}</>}
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-gray-900">
                    Total Entry Fee:
                  </span>
                  <span className="text-xl font-bold text-orange-600">
                    ${totalFee.toFixed(2)}
                  </span>
                </div>
                {confirmedPricing && (
                  <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
                    <p className="font-semibold">Confirmed price details</p>
                    {confirmedPricing.appliedDeals.map((deal, index) => (
                      <div key={`${deal.id || deal.name || 'deal'}-${index}`} className="mt-1 flex justify-between gap-4">
                        <span>{deal.name || 'Entry offer'}</span>
                        <span>-${Number(deal.discount || 0).toFixed(2)}</span>
                      </div>
                    ))}
                    {confirmedPricing.seminarFee > 0 && (
                      <div className="mt-1 flex justify-between gap-4"><span>Seminar registration</span><span>${confirmedPricing.seminarFee.toFixed(2)}</span></div>
                    )}
                    {confirmedPricing.seminarDiscount > 0 && (
                      <div className="mt-1 flex justify-between gap-4"><span>One-time seminar package discount (not per run)</span><span>-${confirmedPricing.seminarDiscount.toFixed(2)}</span></div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Payment Status */}
            {(() => {
              const amountPaid = Number(confirmedPricing?.amountPaid || 0);
              const paymentStatus = confirmedPricing?.paymentStatus || "pending";
              const isPaid = paymentStatus === "paid" || (confirmedTotalFee !== null && amountPaid >= confirmedTotalFee);
              const isWaived = paymentStatus === "waived";
              const isOverpaid = paymentStatus === "overpaid" || (confirmedTotalFee !== null && amountPaid > confirmedTotalFee);
              const statusLabel = isOverpaid ? "Overpaid" : isWaived ? "Waived" : isPaid ? "Paid" : "Pending";
              const statusClass = isOverpaid
                ? "bg-blue-50 border-blue-200 text-blue-900"
                : isWaived
                  ? "bg-purple-50 border-purple-200 text-purple-900"
                  : isPaid
                    ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                    : "bg-yellow-50 border-yellow-200 text-yellow-900";
              return (
                <div className={`border rounded-lg p-4 ${statusClass}`}>
                  <p className="text-sm">
                    <strong>Payment Status:</strong> {statusLabel}
                  </p>
                  {amountPaid > 0 && <p className="text-xs mt-1">Recorded payments: ${amountPaid.toFixed(2)}</p>}
                  {!isPaid && !isWaived && !isOverpaid && (
                    <p className="text-xs mt-1">Please contact the trial secretary for payment instructions.</p>
                  )}
                </div>
              );
            })()}

            <Button onClick={() => window.location.reload()} className="w-full">
              Submit Another Entry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header */}
        <Card className="mb-6">
          <CardHeader>
            <div className="flex items-start justify-between">
              <div>
                <CardTitle className="text-2xl">{trial.trial_name}</CardTitle>
                <div className="text-base mt-2 text-gray-600">
                  <div className="flex items-center gap-2 mb-1">
                    <Calendar className="h-4 w-4" />
                    <span>
                      {(() => {
                        const [startYear, startMonth, startDay] =
                          trial.start_date.split("-").map(Number);
                        const [endYear, endMonth, endDay] = trial.end_date
                          .split("-")
                          .map(Number);
                        const startDate = new Date(
                          startYear,
                          startMonth - 1,
                          startDay,
                          12,
                          0,
                          0,
                        );
                        const endDate = new Date(
                          endYear,
                          endMonth - 1,
                          endDay,
                          12,
                          0,
                          0,
                        );
                        return `${startDate.toLocaleDateString()} - ${endDate.toLocaleDateString()}`;
                      })()}
                    </span>
                  </div>
                  <div>📍 {trial.location}</div>
                  <div>🏆 Hosted by {trial.club_name}</div>
                </div>
              </div>
              {existingEntry && (
                <div className="flex items-center gap-2 text-orange-600">
                  <Edit className="h-4 w-4" />
                  <span className="text-sm font-medium">Edit Mode</span>
                </div>
              )}
            </div>
          </CardHeader>
        </Card>

        {error && (
          <Alert variant="destructive" className="mb-6">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {/* Notice to Exhibitors */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5" />
              C-WAGS Notice to Exhibitors
            </CardTitle>
            <CardDescription>
              Please read this important information before entering
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
              <div className="text-sm text-orange-900 space-y-3 leading-relaxed">
                <p>
                  <strong>C-WAGS Notice to Exhibitors</strong>
                </p>
                <p>
                  Competitors, through submission of entry, acknowledge that
                  they are knowledgeable of C-WAGS rules and regulations
                  including but not limited to the following rules regarding
                  entry:
                </p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>
                    All exhibitors are expected to treat the judges, trial
                    hosts, your canine partner and all other exhibitors with
                    respect.
                  </li>
                  <li>
                    All judges and trial hosts are expected to show respect to
                    all exhibitors.
                  </li>
                  <li>
                    This trial is open to all dogs registered with C-WAGS.
                  </li>
                  <li>
                    Trial Hosts may elect to accept FOR EXHIBITION ONLY entries
                    of non-registered dogs.
                  </li>
                  <li>
                    Teams may be entered in multiple levels/classes at the same
                    trial.
                  </li>
                  <li>
                    Dogs must be shown by a member of the owner's immediate
                    family.
                  </li>
                  <li>
                    Collars: The dog must wear a flat type collar (buckle, snap
                    or proper fit martingale) and/or body harness in the ring.
                    Electronic training collars are not allowed on the show
                    grounds.
                  </li>
                  <li>
                    Owners with disabilities are encouraged to compete. Any
                    necessary modifications to the exercises must be provided by
                    the handler to the judge and approved by the judge.
                  </li>
                  <li>
                    Safety shall always be of foremost consideration in actions
                    and conduct by handlers at all times. Handlers, through
                    entry at this event, accept full responsibility for
                    themselves and the actions of their dogs.
                  </li>
                </ul>
                <p className="pt-2">
                  <strong>In addition:</strong>
                </p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>
                    The organizing committee may refuse any entry for any
                    reason.
                  </li>
                  <li>
                    THERE SHALL BE NO REFUND for entries in the event a dog
                    and/or handler are dismissed from competition, regardless of
                    reason for such dismissal. There will be no refunds if the
                    trial has to be cancelled for any reason.
                  </li>
                </ul>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Waiver and Acceptance */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5" />
              C-WAGS Disclaimer & Liability Waiver
            </CardTitle>
            <CardDescription>
              Please read and accept the waiver before proceeding
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="bg-gray-50 p-4 rounded border max-h-64 overflow-y-auto">
              <div className="text-sm whitespace-pre-wrap">
                {trial.waiver_text || "No waiver text provided."}
              </div>
            </div>
            <div className="flex items-center space-x-2">
              <Checkbox
                id="waiver"
                checked={formData.waiver_accepted}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({
                    ...prev,
                    waiver_accepted: checked as boolean,
                  }))
                }
              />
              <Label htmlFor="waiver" className="text-sm">
                I have read and accept the waiver agreement *
              </Label>
            </div>
          </CardContent>
        </Card>

        {/* ========== NEW SECTION 1: TITLES/ACES ========== */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Award className="h-5 w-5" />
              Titles & Achievements
            </CardTitle>
            <CardDescription>
              Help us have the right ribbons and rosettes on hand!
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="close_to_titles">
                Are you close to obtaining any titles or aces this trial/league?
              </Label>
              <Textarea
                id="close_to_titles"
                value={formData.close_to_titles}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    close_to_titles: e.target.value,
                  }))
                }
                placeholder="e.g., Working towards Scent Detective Title, 1 Q away from Rally Advanced Ace..."
                rows={3}
                className="w-full"
              />
              <p className="text-med text-black-500">
                Let us know what titles or aces you're pursuing so we can ensure
                we have appropriate ribbons/rosettes ready.
              </p>
            </div>
          </CardContent>
        </Card>

        {seminar && seminar.is_open && (
          <Card className="mb-6 border-indigo-200 bg-indigo-50/40">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Calendar className="h-5 w-5" />{seminar.title}</CardTitle>
              <CardDescription>{seminar.description || "Optional seminar registration, once per handler."}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <label className="flex items-start gap-3 cursor-pointer">
                <Checkbox checked={formData.seminar_requested} onCheckedChange={(checked) => setFormData(prev => ({ ...prev, seminar_requested: checked === true }))} />
                <span className="text-sm"><strong>Add a seminar registration</strong><br />Choose handler space to bring a dog, or audit space to observe without a dog.</span>
              </label>
              {formData.seminar_requested && <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button
                  type="button"
                  disabled={seminar.handler_spots_remaining === 0}
                  aria-pressed={formData.seminar_seat_type === 'handler'}
                  variant="outline"
                  className={formData.seminar_seat_type === 'handler' ? 'border-indigo-700 bg-indigo-700 text-white shadow-sm hover:bg-indigo-800 hover:text-white' : 'border-slate-300 bg-white text-slate-900 hover:bg-indigo-50'}
                  onClick={() => setFormData(p => ({ ...p, seminar_seat_type: 'handler' }))}
                >
                  {formData.seminar_seat_type === 'handler' && <CheckCircle className="mr-2 h-4 w-4" aria-hidden="true" />}
                  {formData.seminar_seat_type === 'handler' ? 'Selected: Handler space' : 'Handler space'}{seminar.handler_spots_remaining !== null && seminar.handler_spots_remaining !== undefined ? ` · ${seminar.handler_spots_remaining} available` : ''}
                </Button>
                <Button
                  type="button"
                  disabled={seminar.audit_spots_remaining === 0}
                  aria-pressed={formData.seminar_seat_type === 'audit'}
                  variant="outline"
                  className={formData.seminar_seat_type === 'audit' ? 'border-indigo-700 bg-indigo-700 text-white shadow-sm hover:bg-indigo-800 hover:text-white' : 'border-slate-300 bg-white text-slate-900 hover:bg-indigo-50'}
                  onClick={() => setFormData(p => ({ ...p, seminar_seat_type: 'audit' }))}
                >
                  {formData.seminar_seat_type === 'audit' && <CheckCircle className="mr-2 h-4 w-4" aria-hidden="true" />}
                  {formData.seminar_seat_type === 'audit' ? 'Selected: Audit space' : 'Audit space'}{seminar.audit_spots_remaining !== null && seminar.audit_spots_remaining !== undefined ? ` · ${seminar.audit_spots_remaining} available` : ''}
                </Button>
              </div>}
              {formData.seminar_requested && <p className="text-sm text-slate-700">{formData.seminar_seat_type === 'handler'
                ? seminar.class_bundle_enabled
                  ? `Handler space: $${Number((seminar as any).handler_fee || 0).toFixed(2)}. One active round in each class is free. When you enter every currently offered trial round (FEO counts), ${Number(seminar.class_bundle_remaining_percent || 0)}% is taken off the remaining active run fees. Dropping a round removes that percentage portion before any refund is tracked.`
                  : `Handler space: $${Number((seminar as any).handler_fee || 0).toFixed(2)}. Enter ${seminar.required_regular_runs} or more regular runs across all dogs to qualify for one flat package discount against the combined seminar and trial-entry total — it is not a discount per run.`
                : `Audit space: $${Number((seminar as any).audit_fee || 0).toFixed(2)}. Audit spaces do not qualify for the handler class-package discount.`}</p>}
              <p className="text-xs text-slate-600">The final package total is confirmed after submission, because qualifying regular runs are counted across this handler’s entries.</p>
            </CardContent>
          </Card>
        )}

        {/* ========== NEW SECTION 2: VOLUNTEER POSITIONS ========== */}
        <Card className="mb-6">
          <CardHeader
            className="cursor-pointer select-none"
            onClick={() => setVolunteerOpen((prev) => !prev)}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="h-5 w-5" />
                <div>
                  <CardTitle className="flex items-center gap-2">Volunteer Positions</CardTitle>
                  {!volunteerOpen && (
                    <p className="text-sm text-blue-700 mt-1">
                      🙋 Shows depend on volunteers — click to indicate what
                      you're available for!
                    </p>
                  )}
                </div>
              </div>
              <div className="text-gray-400 text-lg">
                {volunteerOpen ? "▲" : "▼"}
              </div>
            </div>
          </CardHeader>

          {volunteerOpen && (
            <CardContent className="space-y-4">
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                <p className="text-sm text-blue-900">
                  <strong>All trials depend on active participation!</strong>{" "}
                  Please select what you can assist with during rounds you are
                  NOT competing. Thank you for your support!
                </p>
              </div>

              <div className="space-y-4">
                {trialDays.map(
                  (day: {
                    id: string;
                    day_number: number;
                    trial_date: string;
                  }) => {
                    // ✅ FIX: Use 12 noon date parsing to avoid timezone issues
                    const formatDayDate = (dateString: string) => {
                      const parts = dateString.split("-");
                      const date = new Date(
                        parseInt(parts[0]),
                        parseInt(parts[1]) - 1,
                        parseInt(parts[2]),
                        12,
                        0,
                        0, // Set to noon to avoid timezone issues
                      );

                      return date.toLocaleDateString("en-US", {
                        weekday: "long",
                        month: "long",
                        day: "numeric",
                        year: "numeric",
                      });
                    };

                    return (
                      <div key={day.id} className="border rounded-lg p-4">
                        <h4 className="font-semibold mb-3">
                          Day {day.day_number} - {formatDayDate(day.trial_date)}
                        </h4>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {(
                            [
                              "Timer",
                              "Clean_box_setter",
                              "Gate_person",
                              "Shoe_runner",
                            ] as const
                          ).map((position) => (
                            <div
                              key={position}
                              className="flex items-center space-x-2"
                            >
                              <Checkbox
                                id={`volunteer-day${day.day_number}-${position}`}
                                checked={
                                  formData.volunteer_preferences[
                                    `day_${day.day_number}`
                                  ]?.[position] || false
                                }
                                onCheckedChange={(checked) => {
                                  setFormData((prev) => ({
                                    ...prev,
                                    volunteer_preferences: {
                                      ...prev.volunteer_preferences,
                                      [`day_${day.day_number}`]: {
                                        ...(prev.volunteer_preferences[
                                          `day_${day.day_number}`
                                        ] || {
                                          Timer: false,
                                          Clean_box_setter: false,
                                          Gate_Person: false,
                                          Shoe_runner: false,
                                        }),
                                        [position]: checked as boolean,
                                      },
                                    },
                                  }));
                                }}
                              />
                              <Label
                                htmlFor={`volunteer-day${day.day_number}-${position}`}
                                className="text-sm cursor-pointer"
                              >
                                {position
                                  .split("_")
                                  .map(
                                    (word) =>
                                      word.charAt(0).toUpperCase() +
                                      word.slice(1),
                                  )
                                  .join(" ")}
                              </Label>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  },
                )}
              </div>
            </CardContent>
          )}
        </Card>

        {/* C-WAGS Lookup */}
        <Card id="cwags-lookup-section" className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Search className="h-5 w-5" />
              C-WAGS Number Lookup
            </CardTitle>
            <CardDescription>
              Start here. Use your official number, or choose the waiting option if C-WAGS has not issued it yet.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border bg-blue-50 p-4 text-sm text-blue-950">
              <p className="font-semibold">How to begin</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5">
                <li>If you have a C-WAGS number, enter it with the email previously used for that dog, then select <strong>Lookup</strong>.</li>
                <li>If the number has not arrived, check <strong>Waiting for a Number / Update a Pending Entry</strong>. Use the same email, phone number, and dog name whenever you return.</li>
                <li>If you entered while waiting and now have the official number, use that same waiting section to find your entry. The official-number box will appear after your entry is found.</li>
                <li>After lookup, complete the form, choose the rounds, accept the waiver, and submit.</li>
              </ol>
            </div>
            <div className="flex items-start gap-3 rounded-lg border p-4">
              <Checkbox
                id="registration-pending"
                checked={registrationPending}
                onCheckedChange={(checked) => {
                  const pending = checked === true;
                  setRegistrationPending(pending);
                  setPendingEditOnly(false);
                  setOfficialNumberNotice(null);
                  setLookupError(null); setError(null); setExistingEntry(null); setOriginalFormData(null); setRegistryVerification(null);
                  setFormData((prev) => ({ ...prev, cwags_number: "", selected_rounds: [], feo_selections: [], division_selections: {}, jump_height_selections: {} }));
                }}
              />
              <div>
                <Label htmlFor="registration-pending" className="font-semibold">Waiting for a Number / Update a Pending Entry</Label>
                <p className="mt-1 text-xs text-gray-600">Use this when entering without a number and when returning later to add the official number.</p>
              </div>
            </div>
            {!registrationPending ? <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-2">
              <Input
                placeholder="12-3456-78"
                value={cwagsInputValue}
                onChange={(e) => {
                  setCwagsInputValue(e.target.value.toUpperCase());
                  setLookupError(null);
                  setRegistryVerification(null);
                  setExistingEntry(null);
                }}
                onKeyPress={(e) => {
                  if (e.key === "Enter") {
                    handleCwagsSubmit();
                  }
                }}
                className="flex-1"
              />
              <Input
                type="email"
                placeholder="Email address"
                value={lookupEmail}
                onChange={(e) => {
                  setLookupEmail(e.target.value);
                  setLookupError(null);
                  setFormData((prev) => ({ ...prev, handler_email: e.target.value }));
                  setRegistryVerification(null);
                  setExistingEntry(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCwagsSubmit();
                }}
              />
              <Button
                onClick={handleCwagsSubmit}
                disabled={registryLoading || !cwagsInputValue || !lookupEmail.trim()}
                className="border-2 border-purple-600 bg-purple-600 text-white hover:bg-purple-700 hover:text-white transition-colors disabled:opacity-70"
              >
                {registryLoading ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Checking...
                  </span>
                ) : (
                  "Lookup"
                )}
              </Button>
            </div> : <div className="space-y-3">
              <div className="rounded-lg border border-purple-200 bg-purple-50 p-3 text-sm text-purple-950">
                <p className="font-semibold">
                  {pendingEditOnly
                    ? "Edit this waiting-number entry"
                    : "Already entered or still waiting for your official number?"}
                </p>
                <p className="mt-1">
                  Enter the same email and phone number used on the original entry, then select <strong>Find My Pending Entry</strong>. You can update the rounds now; adding the official number is optional until it arrives.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <Input type="email" placeholder="Email address" value={lookupEmail} onChange={(e) => { setLookupEmail(e.target.value); setFormData((prev) => ({ ...prev, handler_email: e.target.value })); setRegistryVerification(null); setExistingEntry(null); }} />
                <Input type="tel" placeholder="Phone number" value={pendingLookupPhone} onChange={(e) => { setPendingLookupPhone(e.target.value); setFormData((prev) => ({ ...prev, handler_phone: e.target.value })); setRegistryVerification(null); setExistingEntry(null); }} />
                <Input placeholder="Dog's call name" value={pendingLookupDog} onChange={(e) => { setPendingLookupDog(e.target.value); setFormData((prev) => ({ ...prev, dog_call_name: e.target.value })); setRegistryVerification(null); setExistingEntry(null); }} />
              </div>
              <Button onClick={handlePendingRegistrationLookup} disabled={registryLoading || !lookupEmail.trim() || !pendingLookupPhone.trim() || !pendingLookupDog.trim()} className="w-full border-2 border-purple-600 bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-70">
                {registryLoading ? <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Checking...</span> : pendingEditOnly ? "Find My Pending Entry" : "Find My Pending Entry or Start a New Entry"}
              </Button>
              <p className="text-xs text-gray-600">For your privacy, email and phone must both match. Dog name helps select the right entry. Your temporary record is not added to the official C-WAGS registry.</p>
            </div>}
            {lookupError && (
              <Alert variant="destructive" className="mt-3">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{lookupError}</AlertDescription>
              </Alert>
            )}
            {officialNumberNotice && (
              <Alert className="mt-3 border-green-400 bg-green-50 text-green-950">
                <AlertDescription>
                  <strong>Official C-WAGS number saved.</strong> {officialNumberNotice}
                </AlertDescription>
              </Alert>
            )}
            {!registrationPending && <p className="text-xs text-gray-500 mt-1">
              Existing entries are shown only when the registration number and email match.
            </p>}
            <p className="text-xs text-gray-500 mt-1">
              For privacy, repeated unsuccessful verification attempts temporarily pause lookup
              for that C-WAGS number from your current network. This does not lock your account
              or affect account login.
            </p>
            {existingEntry && (
              <Alert className="mt-4">
                <Edit className="h-4 w-4" />
                <AlertDescription>
                  Editing existing entry for {existingEntry.handler_name} /{" "}
                  {existingEntry.dog_call_name}
                </AlertDescription>
              </Alert>
            )}
            {registrationPending && existingEntry && (
              <div className="rounded-lg border-2 border-green-500 bg-green-50 p-4">
                <p className="text-lg font-bold text-green-950">Step 2 — Add the official C-WAGS number</p>
                <p className="mt-1 text-sm text-green-900">We found the pending entry for <strong>{existingEntry.dog_call_name}</strong>. Enter the newly issued number below. It updates this entry and keeps all selected rounds; it does not create a second entry.</p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <Input aria-label="Official C-WAGS number" placeholder="12-3456-78" value={receivedCwagsNumber} onChange={(e) => setReceivedCwagsNumber(e.target.value.toUpperCase())} />
                  <Button type="button" onClick={handleAssignOfficialNumber} disabled={!receivedCwagsNumber.trim() || assigningOfficialNumber} className="bg-green-700 text-white hover:bg-green-800">
                    {assigningOfficialNumber ? <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Saving...</span> : "Save Official Number"}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-green-900">This saves immediately. You do not need to submit the full entry form again.</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Handler Information */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <User className="h-5 w-5" />
              Handler Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label>Handler Name *</Label>
                <Input
                  value={formData.handler_name}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      handler_name: e.target.value,
                    }))
                  }
                  required
                />
              </div>
              <div>
                <Label>Handler Email - To send your entry confirmation</Label>
                <Input
                  type="email"
                  value={formData.handler_email}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      handler_email: e.target.value,
                    }))
                  }
                  required
                />
              </div>
              <div>
                <Label>Handler Phone *</Label>
                <Input
                  type="tel"
                  value={formData.handler_phone}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      handler_phone: e.target.value,
                    }))
                  }
                  required
                />
              </div>
              <div>
                <Label>Emergency Contact</Label>
                <Input
                  value={formData.emergency_contact}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      emergency_contact: e.target.value,
                    }))
                  }
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Dog Information */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Dog className="h-5 w-5" />
              Dog Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label>Dog Call Name *</Label>
                <Input
                  value={formData.dog_call_name}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      dog_call_name: e.target.value,
                    }))
                  }
                  required
                />
              </div>
              <div>
                <Label>Breed</Label>
                <Input
                  value={formData.dog_breed}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      dog_breed: e.target.value,
                    }))
                  }
                />
              </div>
              <div>
                <Label>Sex</Label>
                <Select
                  value={formData.dog_sex}
                  onValueChange={(value) =>
                    setFormData((prev) => ({ ...prev, dog_sex: value }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select sex" />
                  </SelectTrigger>
                  <SelectContent className="bg-white border-2 border-gray-300 shadow-xl max-h-60 overflow-y-auto">
                    <SelectItem value="Male">Male</SelectItem>
                    <SelectItem value="Female">Female</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex items-center space-x-2">
              <Checkbox
                id="junior"
                checked={formData.is_junior_handler}
                onCheckedChange={(checked) =>
                  setFormData((prev) => ({
                    ...prev,
                    is_junior_handler: checked as boolean,
                  }))
                }
              />
              <Label htmlFor="junior" className="text-sm">
                Junior Handler
              </Label>
            </div>
          </CardContent>
        </Card>

        {/* Class Entries - FIXED VERSION */}
        <div className="mb-6">
          {/* Single Tabs component wrapping BOTH TabsList and TabsContent */}
          <Tabs
            value={selectedDayTab}
            onValueChange={setSelectedDayTab}
            className="w-full"
          >
            {/* Sticky Header Container */}
            <div className="sticky top-0 z-30 bg-gray-50 pt-6">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        <FileText className="h-5 w-5" />
                        Class Entries
                      </CardTitle>
                      <CardDescription>
                        Select the class entries and rounds you want to enter.
                      </CardDescription>
                    </div>

                    {/* Submit Button - Top Right */}
                    <Button
                      onClick={performSubmit}
                      disabled={submitting || !formData.waiver_accepted}
                      size="lg"
                      className="min-w-[140px] shrink-0 border-2 border-purple-600 bg-purple-600 text-white transition-colors hover:border-purple-700 hover:bg-purple-700 disabled:cursor-not-allowed disabled:border-gray-300 disabled:bg-gray-200 disabled:text-gray-500 disabled:opacity-100"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          {existingEntry ? "Updating..." : "Submitting..."}
                        </>
                      ) : (
                        <>{existingEntry ? "Update Entry" : "Submit Entry"}</>
                      )}
                    </Button>
                  </div>

                  <Alert className="mt-4 border-orange-300 bg-orange-50">
                    <AlertCircle className="h-4 w-4 text-orange-600" />
                    <AlertDescription className="text-orange-900">
                      Before submitting, click <strong>Lookup</strong> for the
                      C-WAGS number, accept the waiver, and enter the handler
                      email.
                    </AlertDescription>
                  </Alert>

                  {pricingDeals.length > 0 && (
                    <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
                      <h3 className="font-semibold">Available entry offers</h3>
                      <ul className="mt-2 list-disc space-y-1 pl-5">
                        {pricingDeals.map((deal) => (
                          <li key={deal.id}>{formatOffer(deal)}</li>
                        ))}
                      </ul>

                      {formData.selected_rounds.length > 0 && (
                        <div className="mt-3 border-t border-emerald-200 pt-3">
                          {estimatedAppliedDeals.length > 0 ? (
                            <>
                              <p>
                                <strong>You currently qualify for:</strong>{" "}
                                {estimatedAppliedDeals.map(({ deal }) => deal.name).join(", ")}.
                              </p>
                              <p className="mt-1 font-semibold">
                                Estimated selected-run total: ${(selectedEntrySubtotal - estimatedDiscount).toFixed(2)}
                                <span className="ml-2 font-normal text-emerald-800">(includes ${estimatedDiscount.toFixed(2)} in offers)</span>
                              </p>
                            </>
                          ) : (
                            <p>
                              <strong>No offer is estimated yet.</strong> Add qualifying runs to see an estimate.
                            </p>
                          )}
                          <p className="mt-2 text-xs text-emerald-800">
                            This is an estimate for the runs selected on this form. The final total is confirmed when you submit.
                            Handler-based offers can change if another dog is entered, edited, or waitlisted.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {error && (
                    <Alert
                      variant="destructive"
                      className="mt-4"
                      aria-live="polite"
                    >
                      <AlertCircle className="h-4 w-4" />
                      <AlertDescription>
                        <strong>Entry not submitted:</strong> {error}
                      </AlertDescription>
                    </Alert>
                  )}
                </CardHeader>

                <CardContent className="pt-0">
                  {Object.keys(roundsByDay).length > 0 ? (
                    <>
                      {/* Day Tabs - ENHANCED VISIBILITY */}
                      <TabsList
                        className="grid w-full mb-0 bg-gray-100 p-1 gap-1 h-auto"
                        style={{
                          gridTemplateColumns: `repeat(${Math.max(1, Object.keys(roundsByDay).length)}, minmax(0, 1fr))`,
                        }}
                      >
                        {Object.keys(roundsByDay)
                          .sort()
                          .map((day) => {
                            const dayRounds = roundsByDay[parseInt(day)];
                            const dayDate =
                              dayRounds[0]?.trial_classes?.trial_days
                                ?.trial_date;
                            const isDayAccepting =
                              dayAcceptingStatus[parseInt(day)] ?? true;

                            return (
                              <TabsTrigger
                                key={day}
                                value={day}
                                disabled={!isDayAccepting}
                                className={`
              min-w-0 h-auto px-1 py-2 sm:px-3
              ${!isDayAccepting ? "opacity-50 cursor-not-allowed bg-gray-200" : ""}
              data-[state=active]:bg-orange-600 data-[state=active]:text-white 
              data-[state=active]:font-bold data-[state=inactive]:bg-white 
              data-[state=inactive]:text-gray-700 border-2 
              data-[state=active]:border-orange-700 
              data-[state=inactive]:border-gray-300 transition-all
            `}
                              >
                                <div className="text-center min-w-0 leading-tight">
                                  <div className="font-semibold text-sm sm:text-base flex items-center justify-center gap-1 whitespace-nowrap">
                                    Day {day}
                                    {!isDayAccepting && (
                                      <Lock className="h-3 w-3" />
                                    )}
                                  </div>
                                  <div className="text-[11px] sm:text-xs break-words leading-tight mt-1">
                                    {dayDate ? formatDayDate(dayDate) : ""}
                                  </div>
                                  {!isDayAccepting && (
                                    <div className="text-xs text-red-600 font-semibold mt-1">
                                      CLOSED
                                    </div>
                                  )}
                                </div>
                              </TabsTrigger>
                            );
                          })}
                      </TabsList>

                      {Object.entries(dayAcceptingStatus).some(
                        ([_, isAccepting]) => !isAccepting,
                      ) && (
                        <Alert className="mt-4 border-red-200 bg-red-50">
                          <AlertCircle className="h-4 w-4 text-red-600" />
                          <AlertDescription className="text-red-800">
                            <strong>Notice:</strong> Some days are currently
                            closed for entries.
                            {Object.entries(dayAcceptingStatus)
                              .filter(([_, isAccepting]) => !isAccepting)
                              .map(([day]) => ` Day ${day}`)
                              .join(",")}
                            {Object.entries(dayAcceptingStatus).filter(
                              ([_, isAccepting]) => !isAccepting,
                            ).length === 1
                              ? " is"
                              : " are"}{" "}
                            closed.
                          </AlertDescription>
                        </Alert>
                      )}
                    </>
                  ) : (
                    <div className="text-center text-gray-500 py-4">
                      <p>No class information available yet.</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {Object.keys(roundsByDay).length > 0 && (
              <Card className="mt-0 border-t-0 rounded-t-none">
                <CardContent className="pt-4">
                  {/* Tab Content - Scrollable with max height */}
                  <div className="max-h-[600px] overflow-y-auto pr-2">
                    {Object.keys(roundsByDay)
                      .sort()
                      .map((day) => {
                        const isDayAccepting = dayAcceptingStatus[parseInt(day)] ?? true;
                        return (
                        <TabsContent key={day} value={day} className="mt-0">
                          <div className="space-y-3">
                            {roundsByDay[parseInt(day)].map((round) => {
                              const isSelected =
                                formData.selected_rounds.includes(round.id);
                              const isFeo = formData.feo_selections.includes(
                                round.id,
                              );
                              const isScored = scoredRoundIds.has(round.id);
                              const regularFee =
                                round.trial_classes?.entry_fee || 0;
                              const feoFee =
                                round.trial_classes?.feo_price || 0;
                              const showFeoOptions =
                                (round.trial_classes?.feo_available ||
                                  round.feo_available) &&
                                round.trial_classes?.feo_price !== undefined &&
                                round.trial_classes?.feo_price !== null &&
                                round.trial_classes?.feo_price > 0;
                              const isFull = round.is_full === true;

                              // DEBUG: Log EVERY class
                              console.log("=== CLASS DEBUG ===");
                              console.log(
                                "Class Name:",
                                round.trial_classes?.class_name,
                              );
                              console.log(
                                "Class Type:",
                                round.trial_classes?.class_type,
                              );
                              console.log(
                                "Class Type (lowercase):",
                                round.trial_classes?.class_type?.toLowerCase(),
                              );
                              console.log("Is Selected:", isSelected);
                              console.log(
                                "Jump height should show:",
                                isSelected &&
                                  ["rally", "obedience", "games"].includes(
                                    round.trial_classes?.class_type?.toLowerCase() ||
                                      "",
                                  ),
                              );
                              console.log("==================");

                              return (
                                <div
                                  key={round.id}
                                  className={`border rounded-lg p-4 transition-all ${isSelected ? "border-orange-500 bg-orange-50" : "border-gray-200"}`}
                                >
                                  <div className="flex items-center justify-between">
                                    <div className="flex-1">
                                      <div className="flex items-center justify-between mb-2">
                                        <h4 className="font-medium">
                                          {round.trial_classes?.class_name ||
                                            "Unknown Class"}
                                          {round.trial_classes
                                            ?.games_subclass && (
                                            <span className="text-sm text-gray-600 ml-1">
                                              (
                                              {
                                                round.trial_classes
                                                  .games_subclass
                                              }
                                              )
                                            </span>
                                          )}
                                          {isFull && (
                                            <Badge className="ml-2 border border-yellow-400 bg-yellow-100 text-yellow-900">
                                              Full — waitlist only
                                            </Badge>
                                          )}
                                        </h4>
                                        <div className="text-right">
                                          <div className="text-sm text-gray-600">
                                            Judge: {round.judge_name || "TBA"}
                                          </div>
                                          <div className="text-sm text-gray-600">
                                            {formatRoundLabel(round.round_number)}
                                          </div>
                                        </div>
                                      </div>

                                      {isFull && !isSelected && (
                                        <Alert className="mb-3 border-yellow-400 bg-yellow-50 text-yellow-950">
                                          <Clock className="h-4 w-4" />
                                          <AlertDescription>
                                            This round is full. If you select it, your dog will be placed on the waitlist and you will not be charged unless the dog is promoted.
                                          </AlertDescription>
                                        </Alert>
                                      )}

                                      <div className="flex gap-3">
                                        {/* Regular Entry Button */}
                                        <Button
                                          type="button"
                                          size="sm"
                                          onClick={() =>
                                            handleRoundSelection(
                                              round.id,
                                              "regular",
                                            )
                                          }
                                          disabled={isScored || (!isDayAccepting && !isSelected)}
                                          className={`
                                          relative min-w-[140px] font-semibold transition-all duration-200
                                          ${
                                            isSelected && !isFeo
                                              ? "bg-green-600 hover:bg-green-700 text-white border-2 border-green-700 shadow-md"
                                              : "bg-gray-100 hover:bg-gray-200 text-gray-700 border-2 border-gray-300"
                                          }
                                        `}
                                        >
                                          <div className="flex items-center gap-2">
                                            {isSelected && !isFeo && (
                                              <svg
                                                className="w-4 h-4"
                                                fill="currentColor"
                                                viewBox="0 0 20 20"
                                              >
                                                <path
                                                  fillRule="evenodd"
                                                  d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                                                  clipRule="evenodd"
                                                />
                                              </svg>
                                            )}
                                            <span>
                                              {isScored ? "Scored — " : ""}Regular ${regularFee.toFixed(2)}
                                            </span>
                                          </div>
                                        </Button>

                                        {/* FEO Entry Button */}
                                        {showFeoOptions && (
                                          <Button
                                            type="button"
                                            size="sm"
                                            onClick={() =>
                                              handleRoundSelection(
                                                round.id,
                                                "feo",
                                              )
                                            }
                                            disabled={
                                              isScored ||
                                              (!isDayAccepting && !isSelected)
                                            }
                                            className={`
                                            relative min-w-[140px] font-semibold transition-all duration-200
                                            ${
                                              isSelected && isFeo
                                                ? "bg-amber-500 hover:bg-amber-600 text-white border-2 border-amber-600 shadow-md"
                                                : "bg-gray-100 hover:bg-gray-200 text-gray-700 border-2 border-gray-300"
                                            }
                                          `}
                                          >
                                            <div className="flex items-center gap-2">
                                              {isSelected && isFeo && (
                                                <svg
                                                  className="w-4 h-4"
                                                  fill="currentColor"
                                                  viewBox="0 0 20 20"
                                                >
                                                  <path
                                                    fillRule="evenodd"
                                                    d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                                                    clipRule="evenodd"
                                                  />
                                                </svg>
                                              )}
                                              <span>
                                                {isScored ? "Scored — " : ""}FEO ${feoFee.toFixed(2)}
                                              </span>
                                            </div>
                                          </Button>
                                        )}
                                      </div>
                                      {isScored && (
                                        <p className="mt-2 text-sm font-medium text-blue-700">
                                          Recorded score — this round cannot be removed or changed.
                                        </p>
                                      )}

                                      {/* Obedience 1 has no jump; the other jump disciplines require 4–16 inches. */}
                                      {isSelected && requiresJumpHeight(
                                        round.trial_classes?.class_type,
                                        round.trial_classes?.class_name,
                                        round.trial_classes?.class_level,
                                      ) && (
                                        <div className="mt-3">
                                          <Label className="text-sm font-medium text-gray-700 mb-1">
                                            Jump Height (inches) *
                                          </Label>
                                          <Select
                                            value={
                                              formData.jump_height_selections?.[
                                                round.id
                                              ] || ""
                                            }
                                            onValueChange={(value) =>
                                              handleJumpHeightChange(
                                                round.id,
                                                value,
                                              )
                                            }
                                          >
                                            <SelectTrigger className="bg-white border-2 border-gray-300">
                                              <SelectValue placeholder="Select height" />
                                            </SelectTrigger>
                                            <SelectContent className="bg-white">
                                              <SelectItem value="4">
                                                4"
                                              </SelectItem>
                                              <SelectItem value="8">
                                                8"
                                              </SelectItem>
                                              <SelectItem value="12">
                                                12"
                                              </SelectItem>
                                              <SelectItem value="16">
                                                16"
                                              </SelectItem>
                                            </SelectContent>
                                          </Select>
                                        </div>
                                      )}

                                      {/* Division Dropdown */}
                                      {requiresDivision(
                                        round.trial_classes?.class_name,
                                      ) &&
                                        isSelected && (
                                          <select
                                            value={
                                              formData.division_selections[
                                                round.id
                                              ] || ""
                                            }
                                            onChange={(e) =>
                                              handleDivisionChange(
                                                round.id,
                                                e.target.value,
                                              )
                                            }
                                            className="h-9 px-3 border-2 border-purple-300 rounded-md text-sm font-medium bg-purple-50 hover:bg-purple-100 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500 mt-3"
                                            required
                                          >
                                            <option value="">
                                              Select Division *
                                            </option>
                                            <option value="A">
                                              Division A (Beginner)
                                            </option>
                                            <option value="B">
                                              Division B (Experienced)
                                            </option>
                                            <option value="TO">
                                              TO (Trial Official)
                                            </option>
                                            <option value="JR">
                                              JR (Junior Handler)
                                            </option>
                                          </select>
                                        )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </TabsContent>
                        );
                      })}
                  </div>
                </CardContent>
              </Card>
            )}
          </Tabs>
        </div>

        {/* Confirmation Dialog */}
        {showConfirmDialog && confirmationData && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
            <Card className="max-w-md w-full">
              <CardHeader>
                <CardTitle>Confirm Entry Update</CardTitle>
                <CardDescription>
                  You are updating an existing entry. Please confirm the
                  changes.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="bg-orange-50 border border-orange-200 rounded p-4">
                  <p className="text-sm">
                    <strong>Previous selections:</strong>{" "}
                    {confirmationData.originalSelections} classes
                  </p>
                  <p className="text-sm">
                    <strong>New selections:</strong>{" "}
                    {confirmationData.currentSelections} classes
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={() => setShowConfirmDialog(false)}
                    className="flex-1"
                  >
                    Cancel
                  </Button>
                  <Button onClick={handleConfirmedSubmit} className="flex-1">
                    Confirm Update
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* C-WAGS Verification Dialog */}
        {verifyDialog && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-lg p-6 max-w-md w-full mx-4 shadow-xl">
              <h3 className="text-lg font-bold mb-2">Verify Dog & Handler</h3>
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                <p className="font-semibold text-gray-900">
                  Handler: {verifyDialog.handler_name}
                </p>
                <p className="font-semibold text-gray-900">
                  Dog: {verifyDialog.dog_call_name}
                </p>
              </div>
              <p className="text-sm text-gray-700 mb-6">
                Please verify this is the dog/handler team you are wishing to
                use.
              </p>
              <div className="flex gap-3 justify-end">
                <button
                  className="px-4 py-2 rounded border border-gray-300 hover:bg-gray-100 font-medium"
                  onClick={() => {
                    setVerifyDialog(null);
                    setRegistryVerification(null);
                    setExistingEntry(null);
                    setCwagsInputValue("");
                    setFormData((prev) => ({ ...prev, cwags_number: "" }));
                  }}
                >
                  No — Re-enter Number
                </button>
                <button
                  className="px-4 py-2 rounded bg-purple-600 text-white hover:bg-purple-700 font-medium"
                  onClick={() => {
                    setFormData((prev) => ({
                      ...prev,
                      ...verifyDialog.pendingData,
                    }));
                    setRegistryVerification({
                      cwags_number: verifyDialog.pendingData.cwags_number,
                      status: "existing",
                      handler_name: verifyDialog.handler_name,
                      dog_call_name: verifyDialog.dog_call_name,
                    });
                    setVerifyDialog(null);
                  }}
                >
                  Yes — Continue
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
