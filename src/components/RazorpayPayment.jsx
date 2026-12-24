import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import axios from "axios";
import { useOrderContext } from "../Context/OrderContext";
import { CreditCard, Loader2, AlertCircle } from "lucide-react";
import { useAuth } from "../Context/AuthContext.jsx";
import { useWallet } from "../Context/WalletContext.jsx";

// ─── Auth header helper ───────────────────────────────────────────────────────
const authHeader = () => ({
  Authorization: `Bearer ${localStorage.getItem("token")}`,
});

const RazorpayPayment = ({
  orderType,
  onSuccess,
  vegetableOrder,
  couponCode,
  deliveryAddress,
  isCheckoutDisabled,
  walletCreditUsed = 0,
  amountAfterWallet = null,
}) => {
  const {
    selectedOffer,
    selectedVegetables,
    formData,
    navigate,
    setIsOrderPlaced,
    setVegetableOrder,
    paymentMethod,
  } = useOrderContext();

  const { user } = useAuth();
  const { refreshBalance } = useWallet();

  const customerInfo = useMemo(
    () => ({
      name: user?.username || "",
      mobile: user?.phone || "",
      email: user?.email || "",
    }),
    [user],
  );

  const [isLoading, setIsLoading] = useState(false);
  const [pendingVerification, setPendingVerification] = useState(() => {
    const saved = sessionStorage.getItem("pendingPaymentVerification");
    if (!saved) return null;
    try {
      return JSON.parse(saved);
    } catch {
      sessionStorage.removeItem("pendingPaymentVerification");
      return null;
    }
  });
  const [error, setError] = useState(() =>
    sessionStorage.getItem("pendingPaymentVerification")
      ? "A previous payment still needs verification."
      : null,
  );
  const [scriptLoaded, setScriptLoaded] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // ─── helpers ──────────────────────────────────────────────────────────────
  const getOrderItems = (order) => {
    if (!order) return [];
    if (Array.isArray(order)) return order;
    if (order.items && Array.isArray(order.items)) return order.items;
    return [];
  };

  const getOrderSummary = (order) => {
    if (order && typeof order === "object" && order.summary) return order.summary;
    return null;
  };

  // ─── clear all cart state after order ────────────────────────────────────
  const clearCartAfterOrder = useCallback(async () => {
    // 1. Backend cart clear
    try {
      await axios.delete("/api/cart/clear", { headers: authHeader() });
    } catch (_) {
      // non-critical
    }

    // 2. React state reset
    if (setVegetableOrder) setVegetableOrder([]);

    // 3. localStorage / sessionStorage cleanup
    localStorage.removeItem("orderSummary");
    localStorage.removeItem("vegbazar_cart");
    sessionStorage.removeItem("pendingOrderData");
    sessionStorage.removeItem("pendingPaymentVerification");
  }, [setVegetableOrder]);

  const useV2Checkout = import.meta.env.VITE_NEW_CHECKOUT_FLOW === "true";

  const getOrCreateCheckoutIdempotencyKey = useCallback(() => {
    let key = sessionStorage.getItem("checkoutIdempotencyKey");
    if (!key) {
      key = crypto.randomUUID
        ? crypto.randomUUID()
        : `chk_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
      sessionStorage.setItem("checkoutIdempotencyKey", key);
    }
    return key;
  }, []);

  const verifyCapturedPayment = useCallback(async (verifyData) => {
    const verifyResult = await axios.post(
      useV2Checkout ? `/api/payments/v2/verify` : `/api/orders/verify-payment`,
      verifyData,
      { timeout: 15000 },
    );

    if (verifyResult.status === 202) {
      throw new Error("Payment verification is still being reconciled. Retry shortly.");
    }
    if (verifyResult.status !== 200 || !verifyResult.data?.success || !verifyResult.data?.data) {
      throw new Error(verifyResult.data?.message || "Payment verification failed");
    }

    sessionStorage.removeItem("pendingPaymentVerification");
    sessionStorage.removeItem("checkoutIdempotencyKey");
    setPendingVerification(null);
    await clearCartAfterOrder();
    if (verifyData.walletCreditUsed > 0) await refreshBalance();
    setIsOrderPlaced(true);

    if (onSuccess) {
      onSuccess();
    } else {
      navigate("/order-success", {
        state: { orderData: verifyResult.data.data || verifyResult.data },
      });
    }
  }, [clearCartAfterOrder, navigate, onSuccess, refreshBalance, setIsOrderPlaced]);

  const isCustomOrder = useMemo(() => {
    return orderType === "custom" || getOrderItems(vegetableOrder).length > 0;
  }, [orderType, vegetableOrder]);

  const isBasketOrder = useMemo(() => {
    return (
      orderType === "basket" ||
      (selectedOffer && selectedVegetables?.length > 0)
    );
  }, [orderType, selectedOffer, selectedVegetables]);

  // ─── total amount ─────────────────────────────────────────────────────────
  const totalAmount = useMemo(() => {
    if (isCustomOrder && vegetableOrder) {
      const items = getOrderItems(vegetableOrder);
      const summary = getOrderSummary(vegetableOrder);

      if (summary?.totalAmount && summary.totalAmount > 0) {
        return summary.totalAmount;
      }

      const subtotal = items.reduce((acc, item) => {
        const price = parseFloat(item.pricePerUnit) || parseFloat(item.price) || 0;
        const qty = parseInt(item.quantity) || 0;
        return acc + price * qty;
      }, 0);

      const delivery = summary?.deliveryCharges ?? 30;
      return subtotal > 0 ? subtotal + delivery : 0;
    }

    if (isBasketOrder && selectedOffer) {
      const offerPrice = selectedOffer.price || 0;
      const discount = couponCode?.discount || 0;
      const deliveryCharge = selectedOffer.deliveryCharges ?? 30;
      return Math.max(0, offerPrice - discount) + deliveryCharge;
    }

    return 0;
  }, [isCustomOrder, isBasketOrder, vegetableOrder, selectedOffer, couponCode]);

  // ─── actual charge amount after wallet deduction ──────────────────────────
  // Always use amountAfterWallet when provided (passed from VegetableCart).
  // Razorpay must only charge the remaining amount, not the full total.
  const chargeAmount = useMemo(() => {
    if (amountAfterWallet !== null && amountAfterWallet !== undefined) {
      return Math.max(0, amountAfterWallet);
    }
    return totalAmount;
  }, [amountAfterWallet, totalAmount]);

  const displayAmount = chargeAmount;

  // ─── load Razorpay script ─────────────────────────────────────────────────
  const loadScript = useCallback((src) => {
    return new Promise((resolve) => {
      if (window.Razorpay) {
        setScriptLoaded(true);
        resolve(true);
        return;
      }

      const script = document.createElement("script");
      script.src = src;
      script.onload = () => {
        setScriptLoaded(true);
        resolve(true);
      };
      script.onerror = () => {
        console.error("❌ Razorpay script failed to load");
        setScriptLoaded(false);
        resolve(false);
      };
      document.body.appendChild(script);
    });
  }, []);

  useEffect(() => {
    if (paymentMethod === "ONLINE") {
      loadScript("https://checkout.razorpay.com/v1/checkout.js");
    }
  }, [paymentMethod, loadScript]);

  // ─── build order data ─────────────────────────────────────────────────────
  const buildOrderData = useCallback(
    (orderId) => {
      try {
        const extractedCouponCode =
          typeof couponCode === "string" ? couponCode : couponCode?.code || null;

        if (isCustomOrder && vegetableOrder) {
          const items = getOrderItems(vegetableOrder);
          const summary = getOrderSummary(vegetableOrder);

          const selectedVegetablesData = (items || []).map((item) => ({
            vegetable: item.id || item.vegetableId,
            weight: item.weight,
            quantity: item.quantity,
            pricePerUnit: parseFloat(item.pricePerUnit) || parseFloat(item.price) || 0,
            subtotal:
              (parseFloat(item.pricePerUnit) || parseFloat(item.price) || 0) *
              (item.quantity || 0),
            isFromBasket: false,
          }));

          return {
            orderId,
            orderType: "custom",
            customerInfo: customerInfo || formData || {},
            deliveryAddressId: deliveryAddress?._id || null,
            selectedVegetables: selectedVegetablesData,
            vegetablesTotal:
              summary?.subtotal ||
              items.reduce((total, item) => {
                const price = parseFloat(item.pricePerUnit) || parseFloat(item.price) || 0;
                return total + price * (item.quantity || 0);
              }, 0),
            totalAmount,
            paymentMethod: walletCreditUsed > 0 ? "WALLET_ONLINE" : "ONLINE",
            walletCreditUsed,
            finalPayableAmount: amountAfterWallet ?? totalAmount,
            orderStatus: "placed",
            orderDate: new Date().toISOString(),
            couponCode: extractedCouponCode,
            couponDiscount: couponCode?.discount || 0,
          };
        }

        if (isBasketOrder) {
          return {
            orderId,
            orderType: "basket",
            customerInfo: customerInfo || formData || {},
            deliveryAddressId: deliveryAddress?._id || null,
            selectedBasket: selectedOffer?._id || selectedOffer?.id || selectedOffer,
            selectedVegetables: selectedVegetables || [],
            orderDate: new Date().toISOString(),
            totalAmount,
            paymentMethod: walletCreditUsed > 0 ? "WALLET_ONLINE" : "ONLINE",
            walletCreditUsed,
            finalPayableAmount: amountAfterWallet ?? totalAmount,
            orderStatus: "placed",
            couponCode: extractedCouponCode,
            couponDiscount: couponCode?.discount || 0,
          };
        }

        throw new Error("Invalid order type");
      } catch (error) {
        console.error("❌ Error building order data:", error);
        throw error;
      }
    },
    [
      isCustomOrder, isBasketOrder, vegetableOrder, formData, customerInfo,
      deliveryAddress, selectedOffer, selectedVegetables, totalAmount,
      couponCode, walletCreditUsed, amountAfterWallet,
    ],
  );

  // ─── create & open Razorpay ───────────────────────────────────────────────
  const createOrder = async () => {
    if (isLoading) return;

    setIsLoading(true);
    setError(null);

    try {
      if (!customerInfo?.name || !customerInfo?.mobile) {
        throw new Error("Customer information is incomplete");
      }

      // Validate full order total (not chargeAmount — wallet may cover everything)
      if (totalAmount <= 0) {
        throw new Error("Invalid order amount");
      }

      const extractedCouponCode =
        typeof couponCode === "string" ? couponCode : couponCode?.code || null;

      if (!scriptLoaded) {
        const res = await loadScript("https://checkout.razorpay.com/v1/checkout.js");
        if (!res) {
          throw new Error("Razorpay SDK failed to load. Please check your internet connection.");
        }
      }

      const orderData = buildOrderData(null);

      const createPayload = useV2Checkout
        ? { ...orderData, useWallet: walletCreditUsed > 0 }
        : orderData;
      const createHeaders = useV2Checkout
        ? { "Idempotency-Key": getOrCreateCheckoutIdempotencyKey() }
        : undefined;

      const result = await axios.post(
        useV2Checkout ? `/api/payments/v2/checkout` : `/api/orders/create-order`,
        createPayload,
        { timeout: 15000, ...(createHeaders ? { headers: createHeaders } : {}) },
      );

      if (!result?.data?.data?.razorpayOrder?.id) {
        throw new Error("Failed to create order. Please try again.");
      }

      const razorpayOrderId = result.data.data.razorpayOrder.id;
      const actualOrderId = useV2Checkout
        ? result.data.data.order?.orderId
        : result.data.data.orderData.orderId;
      const actualChargeAmount = result.data.data.razorpayOrder.amount;
      // Use backend's Razorpay amount (already wallet-adjusted).
      // Fall back to chargeAmount (amountAfterWallet) — never full totalAmount.
      const amount = actualChargeAmount || Math.round(chargeAmount * 100);
      const currency = "INR";

      orderData.orderId = actualOrderId;
      sessionStorage.setItem("pendingOrderData", JSON.stringify(orderData));

      const description = isCustomOrder
        ? "Custom Vegetable Order"
        : selectedOffer?.title || "Basket Order";

      let razorpayKey = import.meta.env.VITE_RAZORPAY_KEY_ID;
      if (!razorpayKey) {
        const keyRes = await axios.get("/api/orders/get-key", { timeout: 10000 });
        razorpayKey = keyRes?.data?.data?.key;
      }
      if (!razorpayKey) {
        throw new Error("Payment gateway key is not configured.");
      }

      const options = {
        key: razorpayKey,
        amount,
        currency,
        name: "VegBazar",
        description,
        order_id: razorpayOrderId,
        handler: async function (response) {
          try {
            const verifyData = {
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_signature: response.razorpay_signature,
              orderId: actualOrderId,
              orderType: isCustomOrder ? "custom" : "basket",
              customerInfo,
              deliveryAddressId: deliveryAddress?._id || null,
              couponCode: extractedCouponCode,
              totalAmount,           // full order total (for records)
              walletCreditUsed,      // wallet portion
              finalPayableAmount: chargeAmount, // actual Razorpay charged amount
            };

            if (isCustomOrder && vegetableOrder) {
              const items = getOrderItems(vegetableOrder);
              verifyData.selectedVegetables = items.map((item) => ({
                vegetable: item.id || item.vegetableId,
                weight: item.weight,
                quantity: item.quantity,
                pricePerUnit: parseFloat(item.pricePerUnit) || parseFloat(item.price) || 0,
              }));
            } else if (isBasketOrder) {
              verifyData.selectedBasket =
                selectedOffer?._id || selectedOffer?.id || selectedOffer;
              verifyData.selectedVegetables = selectedVegetables;
            }

            sessionStorage.setItem(
              "pendingPaymentVerification",
              JSON.stringify(verifyData),
            );
            setPendingVerification(verifyData);
            await verifyCapturedPayment(verifyData);
          } catch (err) {
            console.error("❌ Payment verification error:", err);
            const status = err?.response?.status;
            const serverMsg = err?.response?.data?.message;
            if (status === 400 || status === 404 || status === 409) {
              sessionStorage.removeItem("pendingPaymentVerification");
              if (isMountedRef.current) {
                setPendingVerification(null);
              }
            }
            if (isMountedRef.current) {
              setError(
                status === 400 || status === 404 || status === 409
                  ? serverMsg || err.message
                  : `Payment received but verification is incomplete. Your payment ID: ${response.razorpay_payment_id}. Retry verification before starting another payment.`,
              );
            }
          } finally {
            if (isMountedRef.current) setIsLoading(false);
          }
        },
        prefill: {
          name: customerInfo?.name || "",
          email: customerInfo?.email || "",
          contact: customerInfo?.mobile || "",
        },
        notes: {
          address: deliveryAddress?.street || "",
          area: deliveryAddress?.area || "",
          city: deliveryAddress?.city || "",
          orderId: actualOrderId,
        },
        theme: { color: "#1B4D2B" },
        modal: {
          ondismiss: function () {
            if (isMountedRef.current) {
              setIsLoading(false);
              setError("Payment cancelled. Please try again when ready.");
            }
            sessionStorage.removeItem("pendingOrderData");
          },
        },
      };

      const paymentObject = new window.Razorpay(options);
      paymentObject.open();
    } catch (error) {
      console.error("❌ Payment creation error:", error);

      let errorMessage = "Unable to initiate payment. Please try again.";

      if (error.code === "ECONNABORTED" || error.message.includes("timeout")) {
        errorMessage = "Request timed out. Please check your connection and try again.";
      } else if (error.response?.data?.message) {
        errorMessage = error.response.data.message;
      } else if (error.message) {
        errorMessage = error.message;
      }

      if (isMountedRef.current) {
        setError(errorMessage);
        setIsLoading(false);
      }
    }
  };

  const retryPayment = async () => {
    if (isLoading) return;
    if (!pendingVerification) {
      setError(null);
      return createOrder();
    }

    setIsLoading(true);
    setError(null);
    try {
      await verifyCapturedPayment(pendingVerification);
    } catch (retryError) {
      const status = retryError?.response?.status;
      if (status === 400 || status === 404 || status === 409) {
        sessionStorage.removeItem("pendingPaymentVerification");
        if (isMountedRef.current) setPendingVerification(null);
      }
      if (isMountedRef.current) {
        setError(retryError.response?.data?.message || retryError.message);
      }
    } finally {
      if (isMountedRef.current) setIsLoading(false);
    }
  };

  // ─── UI ───────────────────────────────────────────────────────────────────
  if (error) {
    return (
      <div className="w-full max-w-md mx-auto p-4 font-body">
        <div className="bg-red-50 border border-red-200 rounded-[10px] p-4 mb-4">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <h3 className="font-medium text-red-900 mb-1 text-xs sm:text-sm">
                Payment Error
              </h3>
              <p className="text-red-700 text-xs">{error}</p>
            </div>
          </div>
        </div>
        <button
          onClick={retryPayment}
          disabled={isLoading}
          className={`w-full font-body py-2.5 sm:py-3 rounded-[10px] font-medium transition-colors text-xs sm:text-sm flex items-center justify-center gap-2 ${
            isLoading
              ? "bg-[var(--color-border)] text-[var(--color-text-muted)] cursor-not-allowed"
              : "bg-[var(--color-brand-green)] hover:bg-[var(--color-brand-green-hover)] text-white"
          }`}
        >
          {isLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              {pendingVerification ? "Verifying..." : "Processing..."}
            </>
          ) : (
            <>
              <CreditCard className="w-4 h-4" />
              {pendingVerification ? "Retry Verification" : "Retry Payment"}
            </>
          )}
        </button>
      </div>
    );
  }

  return (
    <div className="w-full max-w-md mx-auto p-4 sm:p-6">
      {isCheckoutDisabled && (
        <div className="mb-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-yellow-800 text-xs sm:text-sm">
          ⚠️ Please select delivery address and payment method to proceed
        </div>
      )}

      {totalAmount > 0 ? (
        <>
          <button
            onClick={createOrder}
            disabled={isCheckoutDisabled || isLoading}
            className={`w-full font-body py-2.5 sm:py-3 rounded-[10px] font-medium transition-colors text-xs sm:text-sm flex items-center justify-center gap-2 ${
              isCheckoutDisabled || isLoading
                ? "bg-[var(--color-border)] text-[var(--color-text-muted)] cursor-not-allowed"
                : "bg-[var(--color-brand-green)] hover:bg-[var(--color-brand-green-hover)] text-white"
            }`}
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Processing...
              </>
            ) : isCheckoutDisabled ? (
              <>
                <AlertCircle className="w-4 h-4" />
                Select Address & Payment
              </>
            ) : (
              <>
                <CreditCard className="w-4 h-4" />
                Pay Now <span className="font-mono">₹{displayAmount.toFixed(2)}</span>
              </>
            )}
          </button>

          {!scriptLoaded && (
            <div className="mt-2 text-center text-xs text-[var(--color-text-muted)] flex items-center justify-center gap-2 font-body">
              <Loader2 className="w-3 h-3 animate-spin text-[var(--color-brand-green)]" />
              Loading payment gateway...
            </div>
          )}

          {isBasketOrder && selectedOffer && (
            <div className="mt-3 text-xs text-[var(--color-text-secondary)] text-center space-y-1 font-body">
              <div>
                Package: <span className="font-mono">₹{selectedOffer.price}</span>
                {couponCode && couponCode.discount > 0 && (
                  <span className="text-[var(--color-brand-green)] font-mono">
                    {" "}- ₹{couponCode.discount} (Coupon)
                  </span>
                )}
                {` + ₹${selectedOffer.deliveryCharges ?? 30} delivery`}
              </div>
              {couponCode && couponCode.code && (
                <div className="text-[var(--color-brand-green)] font-medium">
                  Coupon "{couponCode.code}" applied ✓
                </div>
              )}
            </div>
          )}

          {isCustomOrder && (
            <div className="mt-3 text-xs text-[var(--color-text-secondary)] text-center space-y-1 font-body">
              <div>
                {vegetableOrder?.summary?.deliveryCharges === 0
                  ? "Free Delivery (Order above ₹269)"
                  : `Includes ₹${vegetableOrder?.summary?.deliveryCharges ?? 30} delivery charge`}
              </div>
              {couponCode && (typeof couponCode === "string" || couponCode.code) && (
                <div className="text-[var(--color-brand-green)] font-medium">
                  Coupon "{typeof couponCode === "string" ? couponCode : couponCode.code}" applied ✓
                </div>
              )}
              {walletCreditUsed > 0 && (
                <div className="text-[var(--color-brand-green)] font-mono">
                  ₹{walletCreditUsed.toFixed(2)} paid via wallet
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <button
          disabled
          className="w-full font-body py-2.5 sm:py-3 rounded-[10px] bg-[var(--color-border)] text-[var(--color-text-muted)] cursor-not-allowed font-medium text-xs sm:text-sm"
        >
          Invalid Order Amount
        </button>
      )}
    </div>
  );
};

export default RazorpayPayment;