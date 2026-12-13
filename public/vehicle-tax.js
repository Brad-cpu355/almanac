// Only replace the generated summary. Free-form notes belong to the owner.
export function taxNotes({month,tax,fee}, notes=""){
 const summary="Planning reminder, not official payment deadline. Payment month: "+month+". Annual tax "+tax+" SEK; register fee "+fee+" SEK.";
 if(!notes)return summary;
 return notes.replace(/^Planning reminder, not official payment deadline\. Payment month: [A-ZÅÄÖ]+\. Annual tax \d+ SEK; register fee \d+ SEK\.(?=\s|$)/m,summary);
}
