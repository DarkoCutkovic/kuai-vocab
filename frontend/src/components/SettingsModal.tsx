import { Check, Eye, EyeOff, KeyRound, Trash2, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import type { AiProvider, AiSettings } from "../types";

interface SettingsModalProps {
  settings: AiSettings;
  onSave: (next: AiSettings) => void;
  onClose: () => void;
}

const PROVIDERS: Array<{
  id: AiProvider;
  label: string;
  defaultModel: string;
  keyPlaceholder: string;
}> = [
  {
    id: "deepseek",
    label: "DeepSeek",
    defaultModel: "deepseek-chat",
    keyPlaceholder: "sk-...",
  },
  {
    id: "openai",
    label: "OpenAI",
    defaultModel: "gpt-4o-mini",
    keyPlaceholder: "sk-proj-...",
  },
  {
    id: "gemini",
    label: "Gemini",
    defaultModel: "gemini-2.5-flash",
    keyPlaceholder: "AIza...",
  },
  {
    id: "custom",
    label: "Custom",
    defaultModel: "model-name",
    keyPlaceholder: "API key",
  },
];

export function SettingsModal({ settings, onSave, onClose }: SettingsModalProps) {
  const [provider, setProvider] = useState<AiProvider>(settings.provider);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [model, setModel] = useState(settings.model);
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [showKey, setShowKey] = useState(false);

  const activePreset =
    PROVIDERS.find((p) => p.id === provider) || PROVIDERS[0];

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      provider,
      apiKey: apiKey.trim(),
      model: model.trim(),
      baseUrl: baseUrl.trim(),
    });
    onClose();
  };

  const handleClear = () => {
    setApiKey("");
    setModel("");
    setBaseUrl("");
    onSave({
      provider,
      apiKey: "",
      model: "",
      baseUrl: "",
    });
  };

  return (
    <motion.div
      className="settings-scrim"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="AI Settings"
        className="settings-modal"
        initial={{ opacity: 0, scale: 0.95, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 6 }}
        transition={{ type: "spring", bounce: 0, duration: 0.28 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-header">
          <div className="settings-title-row">
            <KeyRound size={17} strokeWidth={2} />
            <h2>AI Review Settings</h2>
          </div>
          <button
            type="button"
            className="icon-btn pressable"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={18} />
          </button>
        </div>

        <p className="settings-desc">
          Add an API key to unlock the <strong>AI Wand</strong>, which scans your
          queued cards and automatically fixes bad sentences, translations, or
          errors — leaving good cards untouched.
        </p>

        <form onSubmit={handleSubmit} className="settings-form">
          <div className="settings-field">
            <label className="settings-label">Provider</label>
            <div className="provider-pills" role="radiogroup" aria-label="AI Provider">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={provider === p.id}
                  className={`provider-pill pressable${provider === p.id ? " active" : ""}`}
                  onClick={() => setProvider(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-field">
            <label className="settings-label" htmlFor="ai-api-key">
              {activePreset.label} API Key
            </label>
            <div className="key-input-wrap">
              <input
                id="ai-api-key"
                type={showKey ? "text" : "password"}
                className="field-input-sm key-input"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={activePreset.keyPlaceholder}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="key-toggle-btn pressable"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? "Hide API key" : "Show API key"}
              >
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            <p className="settings-hint">
              Saved only in this browser&apos;s localStorage. Sent directly to your
              chosen provider when you click the AI Wand.
            </p>
          </div>

          {provider === "custom" && (
            <div className="settings-field">
              <label className="settings-label" htmlFor="ai-base-url">
                OpenAI-Compatible Base URL
              </label>
              <input
                id="ai-base-url"
                type="url"
                className="field-input-sm"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://openrouter.ai/api/v1"
                required
              />
            </div>
          )}

          <div className="settings-field">
            <label className="settings-label" htmlFor="ai-model">
              Model {provider === "custom" ? "(required)" : "(optional)"}
            </label>
            <input
              id="ai-model"
              type="text"
              className="field-input-sm"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={`Default: ${activePreset.defaultModel}`}
              required={provider === "custom"}
            />
          </div>

          <div className="settings-actions">
            {settings.apiKey ? (
              <button
                type="button"
                className="settings-clear-btn pressable"
                onClick={handleClear}
              >
                <Trash2 size={14} />
                <span>Remove key</span>
              </button>
            ) : (
              <span />
            )}
            <div className="settings-actions-right">
              <button
                type="button"
                className="deck-reset-btn pressable"
                onClick={onClose}
              >
                Cancel
              </button>
              <button type="submit" className="deck-save-btn pressable">
                <Check size={14} strokeWidth={2.5} />
                <span>Save</span>
              </button>
            </div>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}
