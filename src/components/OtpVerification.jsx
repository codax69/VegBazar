import React, { useState, useRef, useEffect } from "react";
import axios from "axios";
import { ArrowLeft, Smartphone, RefreshCw } from "lucide-react";
import { useOrderContext } from "../Context/OrderContext";

const OtpVerification = ({ onSuccess }) => {
  const { formData, navigate } = useOrderContext();
  const [otp, setOtp] = useState(["", "", "", "", "", ""]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [timer, setTimer] = useState(60);
  const [canResend, setCanResend] = useState(false);
  const inputRefs = useRef([]);

  // Timer countdown
  useEffect(() => {
    let interval = null;
    if (timer > 0) {
      interval = setInterval(() => {
        setTimer(timer => timer - 1);
      }, 1000);
    } else {
      setCanResend(true);
    }
    return () => clearInterval(interval);
  }, [timer]);

  // Handle OTP input change
  const handleOtpChange = (index, value) => {
    // Only allow numbers
    if (!/^\d*$/.test(value)) return;

    const newOtp = [...otp];
    newOtp[index] = value;
    setOtp(newOtp);
    setError(""); // Clear error when user starts typing

    // Auto-focus next input
    if (value && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  // Handle backspace
  const handleKeyDown = (index, e) => {
    if (e.key === "Backspace" && !otp[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  // Handle paste
  const handlePaste = (e) => {
    e.preventDefault();
    const pastedData = e.clipboardData.getData("text");
    const digits = pastedData.replace(/\D/g, "").slice(0, 6);

    if (digits.length > 0) {
      const newOtp = [...otp];
      for (let i = 0; i < 6; i++) {
        newOtp[i] = digits[i] || "";
      }
      setOtp(newOtp);

      // Focus the last filled input or first empty one
      const nextEmptyIndex = newOtp.findIndex(digit => digit === "");
      const focusIndex = nextEmptyIndex === -1 ? 5 : nextEmptyIndex;
      inputRefs.current[focusIndex]?.focus();
    }
  };

  // Verify OTP
  const handleVerifyOtp = async () => {
    const otpString = otp.join("");
    if (otpString.length !== 6) {
      setError("Please enter complete 6-digit OTP");
      return;
    }
    setLoading(true);
    setError("");

    try {
      const response = await axios.post(`/api/otp/verify`, {
        email: formData.email,
        otp: otpString,
      });
      if (response.data.success) {
        onSuccess();
      } else {
        setError("Invalid OTP, please try again");
        // Clear OTP inputs on error
        setOtp(["", "", "", "", "", ""]);
        inputRefs.current[0]?.focus();
      }
    } catch (err) {
      console.error("OTP verify error:", err);
      setError("Verification failed, please try again");
      setOtp(["", "", "", "", "", ""]);
      inputRefs.current[0]?.focus();
    } finally {
      setLoading(false);
    }
  };

  // Resend OTP
  const handleResendOtp = async () => {
    setResending(true);
    setError("");

    try {
      const response = await axios.post(`/api/otp/resend`, {
        email: formData.email,
      });

      if (response.data.success) {
        setTimer(60);
        setCanResend(false);
        setOtp(["", "", "", "", "", ""]);
        inputRefs.current[0]?.focus();
      } else {
        setError("Failed to resend OTP, please try again");
      }
    } catch (err) {
      console.error("Resend OTP error:", err);
      setError("Failed to resend OTP, please try again");
    } finally {
      setResending(false);
    }
  };

  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  return (
    <div className="w-full max-w-md mx-auto bg-[var(--color-bg-surface)] border border-[var(--color-border)] p-8 rounded-[12px] font-body">
      {/* Header */}
      <div className="text-center mb-8">
        <button
          onClick={() => navigate("/select-vegetables")}
          className="flex items-center text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] mb-6 transition-colors"
        >
          <ArrowLeft size={20} className="mr-1" /> Back
        </button>

        <div className="bg-[var(--color-tint-green)] w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4">
          <Smartphone className="text-[var(--color-brand-green)]" size={28} />
        </div>

        <h2 className="text-2xl font-display font-semibold text-[var(--color-text-primary)] mb-2">Verify Your Email</h2>
        <p className="text-[var(--color-text-secondary)] text-sm">
          We've sent a verification code to
        </p>
        <p className="text-[var(--color-text-primary)] font-mono font-medium">
          {formData.email}
        </p>
      </div>

      {/* OTP Input Boxes */}
      <div className="mb-6">
        <div className="flex justify-center gap-3 mb-4">
          {otp.map((digit, index) => (
            <input
              key={index}
              ref={(el) => (inputRefs.current[index] = el)}
              type="text"
              maxLength="1"
              value={digit}
              onChange={(e) => handleOtpChange(index, e.target.value)}
              onKeyDown={(e) => handleKeyDown(index, e)}
              onPaste={handlePaste}
              aria-label={`OTP digit ${index + 1}`}
              className={`w-12 h-12 text-center text-xl font-mono font-semibold border-2 rounded-[10px] transition-all duration-200 ${digit
                ? "border-[var(--color-brand-green)] bg-[var(--color-tint-green)] text-[var(--color-brand-green)]"
                : error
                  ? "border-red-400 bg-red-500/10 text-[var(--color-text-primary)]"
                  : "border-[var(--color-border)] bg-[var(--color-bg-app)] text-[var(--color-text-primary)] hover:border-[var(--color-border-strong)] focus:border-[var(--color-brand-green)]"
                } focus:outline-none`}
              autoComplete="off"
            />
          ))}
        </div>

        {error && (
          <div className="text-red-500 text-sm text-center bg-red-500/10 border border-red-500/20 p-2 rounded-[8px]">
            {error}
          </div>
        )}
      </div>

      {/* Verify Button */}
      <button
        onClick={handleVerifyOtp}
        disabled={loading || otp.join("").length !== 6}
        className={`w-full py-3 rounded-[10px] font-semibold text-white transition-all duration-200 ${loading || otp.join("").length !== 6
          ? "bg-[var(--color-border)] text-[var(--color-text-muted)] cursor-not-allowed"
          : "bg-[var(--color-brand-green)] hover:bg-[var(--color-brand-green-hover)] transform hover:scale-[1.02] active:scale-[0.98]"
          }`}
      >
        {loading ? (
          <div className="flex items-center justify-center">
            <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white mr-2"></div>
            Verifying...
          </div>
        ) : (
          "Verify OTP"
        )}
      </button>

      {/* Resend Section */}
      <div className="text-center mt-6">
        {!canResend ? (
          <p className="text-gray-600 text-sm">
            Didn't receive the code?{" "}
            <span className="text-green-600 font-semibold">
              Resend in {formatTime(timer)}
            </span>
          </p>
        ) : (
          <button
            onClick={handleResendOtp}
            disabled={resending}
            className="text-green-600 hover:text-green-700 font-semibold text-sm underline transition-colors flex items-center justify-center mx-auto"
          >
            {resending ? (
              <>
                <RefreshCw className="animate-spin mr-1" size={14} />
                Sending...
              </>
            ) : (
              "Resend OTP"
            )}
          </button>
        )}
      </div>

      {/* Help Text */}
      <p className="text-xs text-gray-500 text-center mt-4">
        Make sure to check your messages and enter the 6-digit code
      </p>
    </div>
  );
};

export default OtpVerification;
