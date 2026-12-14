document.addEventListener("DOMContentLoaded", () => {
// ======================================
// LOAD QUOTE REQUEST
// ======================================

const quoteRequest = JSON.parse(localStorage.getItem("quoteRequest"));

if (!quoteRequest) {

    alert("No quote request found. Please complete the request form first.");

    window.location.href = "request-quote.html";
    return;

}



// ======================================
// CUSTOMER DETAILS
// ======================================

document.getElementById("review-name").textContent =
    quoteRequest.customer.name || "Not provided";

document.getElementById("review-phone").textContent =
    quoteRequest.customer.phone || "Not provided";

document.getElementById("review-email").textContent =
    quoteRequest.customer.email || "Not provided";

document.getElementById("review-design").textContent =
    quoteRequest.design || "No design description provided.";



// ======================================
// ORDER SUMMARY
// ======================================

const orderSummary = document.getElementById("order-summary");

function addSummaryItem(title, fields) {
    const item = document.createElement("div");
    item.className = "summary-item";
    const heading = document.createElement("h4");
    heading.textContent = title;
    item.append(heading);

    for (const [label, value] of fields) {
        const row = document.createElement("p");
        const name = document.createElement("strong");
        name.textContent = `${label}:`;
        row.append(name, ` ${value}`);
        item.append(row);
    }

    orderSummary.append(item);
}

const { cake, cupcakes, miniCakes, cookies } = quoteRequest.products;

if (cake.selected) {
    addSummaryItem("Cake", [["Flavour", cake.flavour], ["Finish", cake.finish], ["Size", cake.size]]);
}
if (cupcakes.selected) {
    addSummaryItem("Cupcakes", [["Style", cupcakes.style], ["Quantity", cupcakes.quantity]]);
}
if (miniCakes.selected) {
    addSummaryItem("Mini Cakes", [["Flavour", miniCakes.flavour], ["Quantity", miniCakes.quantity]]);
}
if (cookies.selected) {
    addSummaryItem("Gourmet Cookies", [["Flavour", cookies.flavour], ["Quantity", cookies.quantity]]);
}



// ======================================
// WHATSAPP
// ======================================

const submitButton = document.getElementById("sendWhatsapp");
const orderConfirmation = document.getElementById("orderConfirmation");

function buildOrderPayload() {
    const selectedProducts = [];

    if (quoteRequest.products.miniCakes.selected) {
        selectedProducts.push(`Mini cakes: ${quoteRequest.products.miniCakes.flavour}, quantity ${quoteRequest.products.miniCakes.quantity}`);
    }

    if (quoteRequest.products.cookies.selected) {
        selectedProducts.push(`Gourmet cookies: ${quoteRequest.products.cookies.flavour}, quantity ${quoteRequest.products.cookies.quantity}`);
    }

    return {
        name: quoteRequest.customer.name,
        email: quoteRequest.customer.email || "",
        phoneNumber: quoteRequest.customer.phone,
        cakeSelected: quoteRequest.products.cake.selected,
        cupcakeSelected: quoteRequest.products.cupcakes.selected,
        flavour: quoteRequest.products.cake.selected ? quoteRequest.products.cake.flavour : null,
        filling: null,
        cakeSize: quoteRequest.products.cake.selected ? quoteRequest.products.cake.size : null,
        designType: quoteRequest.products.cake.selected ? quoteRequest.products.cake.finish : null,
        cupcakeTopping: quoteRequest.products.cupcakes.selected ? quoteRequest.products.cupcakes.style : null,
        cupcakeQuantity: quoteRequest.products.cupcakes.selected ? quoteRequest.products.cupcakes.quantity : 0,
        colorScheme: null,
        message: [quoteRequest.design, ...selectedProducts].filter(Boolean).join("\n"),
        dietary: null,
        occasion: null,
        eventDate: null,
        eventTime: null,
        totalPrice: 0
    };
}

function whatsAppUrl(orderNumber) {

    let message = `Hello Felicia! I'd like to request a quote.\n\n`;
    message += `*Order Number:* ${orderNumber}\n\n`;

    message += `*Customer Details*\n`;
    message += `Name: ${quoteRequest.customer.name}\n`;
    message += `Phone: ${quoteRequest.customer.phone}\n`;
    message += `Email: ${quoteRequest.customer.email}\n\n`;

    message += `*Products*\n`;

    if (quoteRequest.products.cake.selected) {
        message += `🍰 Cake\n`;
        message += `• Flavour: ${quoteRequest.products.cake.flavour}\n`;
        message += `• Finish: ${quoteRequest.products.cake.finish}\n`;
        message += `• Size: ${quoteRequest.products.cake.size}\n\n`;
    }

    if (quoteRequest.products.cupcakes.selected) {
        message += `🧁 Cupcakes\n`;
        message += `• Style: ${quoteRequest.products.cupcakes.style}\n`;
        message += `• Quantity: ${quoteRequest.products.cupcakes.quantity}\n\n`;
    }

    if (quoteRequest.products.miniCakes.selected) {
        message += `🎂 Mini Cakes\n`;
        message += `• Flavour: ${quoteRequest.products.miniCakes.flavour}\n`;
        message += `• Quantity: ${quoteRequest.products.miniCakes.quantity}\n\n`;
    }

    if (quoteRequest.products.cookies.selected) {
        message += `🍪 Gourmet Cookies\n`;
        message += `• Flavour: ${quoteRequest.products.cookies.flavour}\n`;
        message += `• Quantity: ${quoteRequest.products.cookies.quantity}\n\n`;
    }

    message += `*Design Request*\n`;
    message += `${quoteRequest.design}`;

    const phoneNumber = "27813315267";

    return `https://wa.me/${phoneNumber}?text=${encodeURIComponent(message)}`;
}

function showConfirmation(orderNumber, focusLink = false) {
    const tracking = document.createElement("p");
    const number = document.createElement("strong");
    number.textContent = `Your tracking number is ${orderNumber}.`;
    tracking.append(number, " Please save it to track your order.");

    const link = document.createElement("a");
    link.className = "cta-button";
    link.href = whatsAppUrl(orderNumber);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Open WhatsApp with Order Number";

    orderConfirmation.replaceChildren(tracking, link);
    orderConfirmation.hidden = false;
    submitButton.remove();
    if (focusLink) link.focus();
}

const existingOrderNumber = localStorage.getItem("quoteOrderNumber");
if (existingOrderNumber) showConfirmation(existingOrderNumber);

submitButton.addEventListener("click", async () => {
    submitButton.disabled = true;
    submitButton.textContent = "Saving your request…";
    orderConfirmation.hidden = true;

    try {
        const response = await fetch("https://gysxox0q4qvsh4b6tql4gs0r.fra.prisma.build/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildOrderPayload())
        });
        const data = await response.json();

        if (!response.ok || typeof data.orderNumber !== "string" || !data.orderNumber.trim()) {
            throw new Error("The order API did not return a tracking number.");
        }

        localStorage.setItem("quoteOrderNumber", data.orderNumber);
        showConfirmation(data.orderNumber, true);
    } catch (error) {
        console.error(error);
        orderConfirmation.hidden = false;
        orderConfirmation.textContent = "We could not save your request. Please try again.";
        submitButton.textContent = "Save Quote Request";
        submitButton.disabled = false;
    }
});

});
