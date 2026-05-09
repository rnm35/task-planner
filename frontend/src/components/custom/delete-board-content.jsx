/* eslint-disable react/prop-types */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "../ui/button";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { deleteBoard } from "@/http/api";
import { useNavigate } from "react-router-dom";

const DeleteBoardDialogContent = ({ id, board_name }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: deleteBoard,
    onSuccess: () => {
      // Invalidate and refetch
      queryClient.invalidateQueries({ queryKey: ["boards"] });
      navigate("/");
    },
  });

  const handleDelete = () => {
    mutation.mutate(id);
  };
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle className="text-destructive">
          Delete this Board?
        </DialogTitle>
        <DialogDescription>
          Are you sure you want to delete{" "}
          <span className="font-bold dark:text-white">{board_name}</span> the
          board? This action will remove all tasks and cannot be reversed.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button variant="destructive" onClick={handleDelete}>
          Delete
        </Button>
      </DialogFooter>
    </DialogContent>
  );
};

export default DeleteBoardDialogContent;
